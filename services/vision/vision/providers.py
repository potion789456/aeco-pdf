"""Detection providers.

- AnthropicProvider: zero-shot detection with Claude vision + structured outputs.
- TemplateProvider: classical "find more like this" (OpenCV template matching)
  given an exemplar crop — no API key, pixel-exact, ideal for counting identical
  CAD blocks (outlets, detectors, racks). Also what the offline test suite uses.

Both implement `detect(image, query, exemplar) -> list[Detection]` in the
coordinates of the image they were given.
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Protocol

import cv2
import httpx
import numpy as np
from PIL import Image

from .boxes import Detection, nms, sanitize
from .imaging import HIGH_RES_TIER, STANDARD_TIER, resized_size, to_png_base64
from .prompts import DETECTION_SCHEMA, SYSTEM_PROMPT, user_prompt


class ProviderError(RuntimeError):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


class Provider(Protocol):
    name: str

    async def detect(self, image: Image.Image, query: str, exemplar: Image.Image | None) -> list[Detection]: ...


# ── Claude ────────────────────────────────────────────────────────────────────
def anthropic_url() -> str:
    """Messages endpoint; ANTHROPIC_BASE_URL lets you route through a gateway/proxy."""
    return os.environ.get("ANTHROPIC_BASE_URL", "https://api.anthropic.com").rstrip("/") + "/v1/messages"


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0


class AnthropicProvider:
    """Claude vision via the Messages API (plain HTTP — no SDK dependency).

    Coordinates: Claude answers in the pixel space of the image it *processes*,
    after its own downscaling. We therefore pre-resize to exactly that size
    (resized_size) and send it with `oversized_image: "error"` so a mismatch can
    never silently skew boxes; then scale boxes back up to the caller's pixels.
    """

    name = "anthropic"

    def __init__(self, api_key: str, model: str, client: httpx.AsyncClient | None = None, high_res: bool | None = None):
        self.api_key = api_key
        self.model = model
        # Current models use the high-resolution tier (2576 px / 4784 tokens); Haiku 4.5 is standard tier.
        self.tier = (HIGH_RES_TIER if (high_res if high_res is not None else "haiku" not in model) else STANDARD_TIER)
        self.client = client or httpx.AsyncClient(timeout=httpx.Timeout(120, connect=10))
        self.usage = Usage()

    def _image_block(self, img: Image.Image) -> tuple[dict, float, int, int]:
        w, h = resized_size(img.width, img.height, *self.tier)
        scale = img.width / w  # multiply model coords by this to get caller pixels
        if (w, h) != (img.width, img.height):
            img = img.resize((w, h), Image.Resampling.LANCZOS)
        block = {
            "type": "image",
            "source": {"type": "base64", "media_type": "image/png", "data": to_png_base64(img)},
            "transformations": {"oversized_image": "error"},
        }
        return block, scale, w, h

    async def detect(self, image: Image.Image, query: str, exemplar: Image.Image | None) -> list[Detection]:
        content: list[dict] = []
        if exemplar is not None:
            ex_block, *_ = self._image_block(exemplar)
            content.append(ex_block)
        block, scale, sent_w, sent_h = self._image_block(image)
        content.append(block)
        content.append({"type": "text", "text": user_prompt(query, sent_w, sent_h, exemplar is not None)})

        body = {
            "model": self.model,
            "max_tokens": 8192,
            "system": SYSTEM_PROMPT,
            "messages": [{"role": "user", "content": content}],
            "output_config": {"format": {"type": "json_schema", "schema": DETECTION_SCHEMA}},
        }
        headers = {"x-api-key": self.api_key, "anthropic-version": "2023-06-01", "content-type": "application/json"}
        try:
            res = await self.client.post(anthropic_url(), json=body, headers=headers)
        except httpx.HTTPError as e:
            raise ProviderError(f"Vision API unreachable: {e}") from e
        if res.status_code == 429:
            raise ProviderError("Vision API rate-limited; try again shortly", 429)
        if res.status_code >= 400:
            raise ProviderError(f"Vision API error {res.status_code}: {res.text[:300]}")
        data = res.json()
        u = data.get("usage") or {}
        self.usage.input_tokens += int(u.get("input_tokens", 0))
        self.usage.output_tokens += int(u.get("output_tokens", 0))
        if data.get("stop_reason") == "max_tokens":
            raise ProviderError("Vision model ran out of output tokens — select a smaller region")
        text = next((b.get("text", "") for b in data.get("content", []) if b.get("type") == "text"), "")
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError as e:
            raise ProviderError(f"Vision model returned non-JSON output: {text[:200]}") from e

        out: list[Detection] = []
        for d in parsed.get("detections", []):
            box = d.get("box")
            if isinstance(box, list) and len(box) == 4:
                box = [float(v) * scale for v in box]  # model pixels → caller pixels
            b = sanitize(box, image.width, image.height)
            if b is None:
                continue
            conf = d.get("confidence", 0.5)
            conf = min(1.0, max(0.0, float(conf) if isinstance(conf, (int, float)) else 0.5))
            out.append(Detection(b, str(d.get("label") or query).strip().lower()[:60], conf, source=self.model))
        return out


# ── Template matching (exemplar, offline) ─────────────────────────────────────
class TemplateProvider:
    """Normalised cross-correlation of an exemplar over the crop.

    Symbols from the same CAD block are drawn identically at the same scale on
    a sheet, so matching is exact and fast. Rotated copies (0/90/180/270°) are
    also searched, since doors and outlets are placed in every orientation.
    """

    name = "template"

    def __init__(self, threshold: float = 0.72, rotations: bool = True):
        self.threshold = threshold
        self.rotations = rotations

    async def detect(self, image: Image.Image, query: str, exemplar: Image.Image | None) -> list[Detection]:
        if exemplar is None:
            raise ProviderError("Template matching needs an exemplar crop", 400)
        hay = np.asarray(image.convert("L"), dtype=np.uint8)
        tpl0 = np.asarray(exemplar.convert("L"), dtype=np.uint8)
        if tpl0.shape[0] > hay.shape[0] or tpl0.shape[1] > hay.shape[1]:
            raise ProviderError("Exemplar is larger than the search region", 400)
        if tpl0.std() < 2:
            raise ProviderError("Exemplar is blank — draw it tightly around one symbol", 400)
        label = (query or "similar symbol").strip().lower()
        tpls = [tpl0] + ([np.rot90(tpl0, k) for k in (1, 2, 3)] if self.rotations else [])
        dets: list[Detection] = []
        for k, tpl in enumerate(tpls):
            th, tw = tpl.shape
            if th > hay.shape[0] or tw > hay.shape[1]:
                continue
            score = cv2.matchTemplate(hay, np.ascontiguousarray(tpl), cv2.TM_CCOEFF_NORMED)
            # Keep local maxima above threshold (3×3 dilation trick), then NMS.
            peaks = (score >= self.threshold) & (score == cv2.dilate(score, np.ones((3, 3), np.uint8)))
            for y, x in zip(*np.nonzero(peaks)):
                dets.append(Detection((float(x), float(y), float(x + tw), float(y + th)), label, float(score[y, x]), "template", {"rot": k * 90}))
        return nms(dets, 0.3)


def provider_from_env(kind: str, client: httpx.AsyncClient | None = None) -> Provider:
    if kind == "template":
        return TemplateProvider()
    key = os.environ.get("ANTHROPIC_API_KEY", "")
    if not key:
        raise ProviderError("ANTHROPIC_API_KEY is not set on the vision service", 503)
    return AnthropicProvider(key, os.environ.get("VISION_MODEL", "claude-sonnet-5"), client)
