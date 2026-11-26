"""Detection pipeline: tile → provider (concurrently) → map back → NMS."""
from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass

from PIL import Image

from .boxes import Detection, nms
from .imaging import plan_tiles
from .providers import Provider


@dataclass
class DetectResult:
    detections: list[Detection]
    tiles: int
    elapsed_ms: int


async def run_detection(
    provider: Provider,
    image: Image.Image,
    query: str,
    exemplar: Image.Image | None = None,
    *,
    tile_px: int = 1400,
    max_concurrency: int = 4,
    max_results: int = 500,
    min_confidence: float = 0.0,
) -> DetectResult:
    t0 = time.perf_counter()
    # Template matching is exact at any size — only LLMs need tiling to keep small symbols legible.
    tiles = plan_tiles(image.width, image.height, tile_px) if provider.name != "template" else plan_tiles(image.width, image.height, 10**9)
    sem = asyncio.Semaphore(max_concurrency)

    async def one(t):
        crop = image if (t.w, t.h) == image.size else image.crop((t.x, t.y, t.x + t.w, t.y + t.h))
        async with sem:
            found = await provider.detect(crop, query, exemplar)
        # Tile pixels → crop pixels.
        for d in found:
            x1, y1, x2, y2 = d.box
            d.box = (x1 + t.x, y1 + t.y, x2 + t.x, y2 + t.y)
        return found

    results = await asyncio.gather(*(one(t) for t in tiles))
    merged = nms([d for r in results for d in r if d.confidence >= min_confidence], 0.5)
    merged.sort(key=lambda d: (d.box[1], d.box[0]))  # reading order: stable, human-friendly numbering
    return DetectResult(merged[:max_results], len(tiles), int((time.perf_counter() - t0) * 1000))
