"""Image decoding and Claude-compatible pre-resizing.

Claude downscales images that exceed its limits and then answers in the
*resized* pixel space. Rather than guess, we resize ourselves to exactly the
size Claude would use (so its coordinates map 1:1 onto what we sent) and
rescale the answer back to the original crop. The helper below is a direct
port of the one in Anthropic's vision-coordinates docs.
"""
from __future__ import annotations

import base64
import binascii
import io
import math
from dataclasses import dataclass

import numpy as np
from PIL import Image

# Resolution tiers (Anthropic docs, "Resolution tiers").
STANDARD_TIER = (1568, 1568)  # max edge px, max visual tokens
HIGH_RES_TIER = (2576, 4784)

MAX_DECODED_PIXELS = 40_000_000  # refuse decompression bombs


def count_image_tokens(width: int, height: int) -> int:
    """Visual tokens: one per 28x28 px patch."""
    return math.ceil(width / 28) * math.ceil(height / 28)


def resized_size(width: int, height: int, max_edge: int = 1568, max_tokens: int = 1568) -> tuple[int, int]:
    """The size Claude resizes an image to (before padding). Port of the docs helper."""

    def fits(w: int, h: int) -> bool:
        return (
            math.ceil(w / 28) * 28 <= max_edge
            and math.ceil(h / 28) * 28 <= max_edge
            and count_image_tokens(w, h) <= max_tokens
        )

    if fits(width, height):
        return (width, height)
    if height > width:
        rh, rw = resized_size(height, width, max_edge, max_tokens)
        return (rw, rh)
    aspect = width / height
    lo, hi = 1, width
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        if fits(mid, max(round(mid / aspect), 1)):
            lo = mid
        else:
            hi = mid
    return (lo, max(round(lo / aspect), 1))


@dataclass
class Decoded:
    image: Image.Image  # RGB
    width: int
    height: int


def decode_png_base64(data: str) -> Decoded:
    """Decode base64 (optionally a data: URL) into an RGB PIL image with guards."""
    if data.startswith("data:"):
        data = data[data.index(",") + 1 :]
    try:
        raw = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as e:
        raise ValueError(f"imagePngBase64 is not valid base64: {e}") from e
    Image.MAX_IMAGE_PIXELS = MAX_DECODED_PIXELS
    try:
        img = Image.open(io.BytesIO(raw))
        img.load()
    except Image.DecompressionBombError as e:
        raise ValueError("image too large") from e
    except Exception as e:  # noqa: BLE001 - PIL raises many types
        raise ValueError(f"could not decode image: {e}") from e
    img = img.convert("RGB")
    return Decoded(img, img.width, img.height)


def to_png_base64(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def to_gray(img: Image.Image) -> np.ndarray:
    return np.asarray(img.convert("L"))


@dataclass
class Tile:
    """A window of the crop, in crop pixels."""

    x: int
    y: int
    w: int
    h: int


def plan_tiles(width: int, height: int, tile: int = 1400, overlap: float = 0.15) -> list[Tile]:
    """Overlapping tiles covering the crop. One tile when the crop is small.

    Why tile: a 4000 px crop squeezed into Claude's ~1.9 MP budget halves the
    resolution and small symbols (smoke detectors ~ 25 px at 200 dpi) vanish.
    Overlap ensures a symbol cut by one tile edge is whole in its neighbour;
    duplicates are then removed with NMS.
    """
    if width <= tile and height <= tile:
        return [Tile(0, 0, width, height)]
    step = max(1, int(tile * (1 - overlap)))

    def starts(n: int) -> list[int]:
        if n <= tile:
            return [0]
        s = list(range(0, n - tile, step))
        s.append(n - tile)  # last tile flush with the edge
        return sorted(set(s))

    return [Tile(x, y, min(tile, width - x), min(tile, height - y)) for y in starts(height) for x in starts(width)]
