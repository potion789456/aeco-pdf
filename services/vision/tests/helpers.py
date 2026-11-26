"""Synthetic drawings for tests (no fixtures to download)."""
from __future__ import annotations

import base64
import io

import numpy as np
from PIL import Image, ImageDraw


def blank(w: int, h: int) -> Image.Image:
    return Image.new("RGB", (w, h), "white")


def outlet_glyph(size: int = 40) -> Image.Image:
    """A distinctive, asymmetric socket-outlet-like symbol."""
    g = blank(size, size)
    d = ImageDraw.Draw(g)
    d.ellipse([6, 6, size - 6, size - 6], outline="black", width=3)
    d.line([size // 2 - 5, 12, size // 2 - 5, size - 12], fill="black", width=3)
    d.line([size // 2 + 5, 12, size // 2 + 5, size - 12], fill="black", width=3)
    d.rectangle([size - 10, size // 2 - 3, size - 2, size // 2 + 3], fill="black")  # tail → orientation matters
    return g


def plan_with_rooms() -> tuple[Image.Image, dict]:
    """Two rooms side by side, 10 px walls, a 40 px door in the party wall, some furniture + text inside."""
    img = blank(900, 600)
    d = ImageDraw.Draw(img)
    W = 10
    d.rectangle([50, 50, 850, 550], outline="black", width=W)  # outer walls
    d.rectangle([450, 50, 460, 250], fill="black")  # party wall, top part
    d.rectangle([450, 290, 460, 550], fill="black")  # bottom part → 40 px door gap at y 250–290
    d.arc([410, 250, 490, 330], 270, 360, fill="black", width=2)  # door swing
    d.rectangle([150, 150, 250, 220], outline="black", width=2)  # furniture (hole inside room A)
    d.text((300, 400), "OFFICE 1.01", fill="black")
    rooms = {"A_inner": (60, 60, 450, 540), "B_inner": (460, 60, 840, 540)}
    return img, rooms


def b64(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode()


def as_array(img: Image.Image) -> np.ndarray:
    return np.asarray(img)
