"""AECO Viewer — vision service (FastAPI).

    POST /api/detect        find symbols in a drawing crop  → boxes in crop pixels
    POST /api/segment-room  trace a room from one click      → polygon in crop pixels
    GET  /health

Coordinates in and out are *crop pixels* (origin top-left of the PNG the client
sent). The client owns the mapping back to PDF space (src/ai/coords.ts), because
it rendered the crop and knows the exact scale, origin and page rotation.

Run:  pip install -r requirements.txt
      ANTHROPIC_API_KEY=sk-... JWT_SECRET=<same as collab server> uvicorn server:app --port 8008
"""
from __future__ import annotations

import logging
import os
import time
from collections import defaultdict, deque
from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from vision.auth import AuthError, verify_jwt
from vision.detect import run_detection
from vision.imaging import decode_png_base64
from vision.providers import AnthropicProvider, ProviderError, provider_from_env
from vision.segment import SegmentError, segment_room

log = logging.getLogger("vision")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

DEV_SECRET = "dev-only-secret-change-me"  # matches server/server.js default
JWT_SECRET = os.environ.get("JWT_SECRET", DEV_SECRET)
ALLOWED_ORIGINS = [o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "http://localhost:5173").split(",") if o.strip()]
MAX_B64_CHARS = 20_000_000  # ~15 MB PNG
RATE_PER_MINUTE = int(os.environ.get("VISION_RATE_PER_MINUTE", "20"))

app = FastAPI(title="AECO Viewer vision service", version="0.6.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


# ── models (mirror src/ai/regionExtract.ts DetectionRequest) ──────────────────
class PdfBox(BaseModel):
    minX: float
    minY: float
    maxX: float
    maxY: float


class DetectRequest(BaseModel):
    room: str = Field(max_length=200)
    page: int = Field(ge=0)
    pdfBox: PdfBox
    dpi: float = Field(gt=0, le=1200)
    imagePngBase64: str = Field(max_length=MAX_B64_CHARS)
    query: str = Field(min_length=1, max_length=200, description='What to find, e.g. "doors", "smoke detectors"')
    exemplarPngBase64: str | None = Field(default=None, max_length=2_000_000)
    provider: Literal["auto", "claude", "template"] = "auto"
    minConfidence: float = Field(default=0.3, ge=0, le=1)
    maxResults: int = Field(default=300, ge=1, le=2000)


class DetectionOut(BaseModel):
    box: list[float]  # [x_min, y_min, x_max, y_max], crop pixels
    label: str
    confidence: float
    source: str


class DetectResponse(BaseModel):
    detections: list[DetectionOut]
    imageWidth: int
    imageHeight: int
    provider: str
    model: str | None
    tiles: int
    elapsedMs: int
    usage: dict | None = None


class SegmentRequest(BaseModel):
    room: str = Field(max_length=200)
    page: int = Field(ge=0)
    pdfBox: PdfBox
    dpi: float = Field(gt=0, le=1200)
    imagePngBase64: str = Field(max_length=MAX_B64_CHARS)
    click: list[float] = Field(description="[x, y] in crop pixels")
    gapPx: float = Field(default=12, gt=0, le=400, description="Close door openings up to this width (px)")


class SegmentResponse(BaseModel):
    polygon: list[list[float]]  # [[x, y], ...] crop pixels, closed implicitly
    areaPx: float
    perimeterPx: float
    imageWidth: int
    imageHeight: int


# ── auth + rate limiting ──────────────────────────────────────────────────────
_calls: dict[str, deque] = defaultdict(deque)


def current_user(authorization: str | None = Header(default=None)) -> dict:
    """Same HS256 JWT the collab server issues; the vision service never sees passwords."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Sign in required")
    try:
        claims = verify_jwt(authorization[7:].strip(), JWT_SECRET)
    except AuthError as e:
        raise HTTPException(401, f"Unauthorized: {e}") from e
    # Sliding-window rate limit per user — every call can cost real money.
    q, now = _calls[claims.get("sub", "?")], time.monotonic()
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= RATE_PER_MINUTE:
        raise HTTPException(429, "Too many detection requests — wait a minute")
    q.append(now)
    return claims


# ── endpoints ─────────────────────────────────────────────────────────────────
@app.get("/health")
async def health() -> dict:
    return {
        "ok": True,
        "claude": bool(os.environ.get("ANTHROPIC_API_KEY")),
        "model": os.environ.get("VISION_MODEL", "claude-sonnet-5"),
    }


@app.post("/api/detect", response_model=DetectResponse)
async def detect(req: DetectRequest, user: dict = Depends(current_user)) -> DetectResponse:
    try:
        img = decode_png_base64(req.imagePngBase64)
        exemplar = decode_png_base64(req.exemplarPngBase64).image if req.exemplarPngBase64 else None
    except ValueError as e:
        raise HTTPException(400, str(e)) from e

    kind = req.provider
    if kind == "auto":  # an exemplar without a Claude key → exact template matching
        kind = "template" if exemplar is not None and not os.environ.get("ANTHROPIC_API_KEY") else "claude"
    try:
        provider = provider_from_env(kind)
        result = await run_detection(
            provider, img.image, req.query, exemplar, max_results=req.maxResults, min_confidence=req.minConfidence
        )
    except ProviderError as e:
        raise HTTPException(e.status, str(e)) from e

    usage = None
    if isinstance(provider, AnthropicProvider):
        usage = {"inputTokens": provider.usage.input_tokens, "outputTokens": provider.usage.output_tokens}
    log.info(
        "detect user=%s room=%s page=%d query=%r provider=%s tiles=%d found=%d %dms usage=%s",
        user.get("name"), req.room, req.page, req.query, provider.name, result.tiles, len(result.detections), result.elapsed_ms, usage,
    )
    return DetectResponse(
        detections=[DetectionOut(**d.to_json()) for d in result.detections],
        imageWidth=img.width,
        imageHeight=img.height,
        provider=provider.name,
        model=getattr(provider, "model", None),
        tiles=result.tiles,
        elapsedMs=result.elapsed_ms,
        usage=usage,
    )


@app.post("/api/segment-room", response_model=SegmentResponse)
async def segment(req: SegmentRequest, user: dict = Depends(current_user)) -> SegmentResponse:
    if len(req.click) != 2:
        raise HTTPException(422, "click must be [x, y]")
    try:
        img = decode_png_base64(req.imagePngBase64)
        poly = segment_room(img.image, (req.click[0], req.click[1]), gap_px=req.gapPx)
    except SegmentError as e:
        raise HTTPException(422, str(e)) from e
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    log.info("segment user=%s room=%s page=%d vertices=%d", user.get("name"), req.room, req.page, len(poly.points))
    return SegmentResponse(
        polygon=[[round(x, 2), round(y, 2)] for x, y in poly.points],
        areaPx=round(poly.area_px, 2),
        perimeterPx=round(poly.perimeter_px, 2),
        imageWidth=img.width,
        imageHeight=img.height,
    )
