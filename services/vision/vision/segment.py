"""Room boundary extraction from a single click (classical CV, no model).

    ink        = dark pixels (walls, doors, text, furniture…)
    barrier    = morphological CLOSING of ink with a `gap`-sized square:
                 bridges door openings up to `gap` px wide while leaving wall
                 faces exactly where they are (unlike a plain dilation)
    region     = flood fill of NOT barrier from the click
    room       = fill holes (furniture, text, columns inside the room)
    polygon    = largest contour, Douglas–Peucker simplified, optional
                 snapping of near-orthogonal edges

If the region touches the crop border the room isn't closed inside the crop
(or a door gap is wider than `gap`) → report it rather than return a bogus
polygon. The same interface would wrap SAM for scanned/raster drawings.
"""
from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage


class SegmentError(ValueError):
    pass


@dataclass
class RoomPolygon:
    points: list[tuple[float, float]]  # crop pixels
    area_px: float
    perimeter_px: float


def segment_room(
    image: Image.Image,
    click: tuple[float, float],
    gap_px: float = 12.0,
    ink_threshold: int = 160,
    simplify_px: float = 2.0,
    orthogonal: bool = True,
    diagonal_walls: bool = False,
) -> RoomPolygon:
    gray = np.asarray(image.convert("L"))
    h, w = gray.shape
    cx, cy = int(round(click[0])), int(round(click[1]))
    if not (0 <= cx < w and 0 <= cy < h):
        raise SegmentError("click is outside the image")

    ink = gray < ink_threshold
    r = max(1, int(round(gap_px / 2)))
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    # A SQUARE element bridges axis-aligned wall ends completely (no notch left in
    # the doorway) and — unlike a disc — does not round the room's corners.
    # Plans with angled walls can opt into the disc (rounds corners by ~gap/2).
    element = kernel if diagonal_walls else cv2.getStructuringElement(cv2.MORPH_RECT, (2 * r + 1, 2 * r + 1))
    barrier = (cv2.morphologyEx(ink.astype(np.uint8), cv2.MORPH_CLOSE, element) > 0) | ink
    if barrier[cy, cx]:
        # Clicked on/near a line — nudge to the nearest free pixel within 2 gaps.
        free = np.argwhere(~barrier)
        if free.size == 0:
            raise SegmentError("no free space in the image")
        d2 = (free[:, 0] - cy) ** 2 + (free[:, 1] - cx) ** 2
        i = int(np.argmin(d2))
        if d2[i] > (4 * r) ** 2:
            raise SegmentError("click is on a wall — click inside the room")
        cy, cx = map(int, free[i])

    labels, _ = ndimage.label(~barrier)
    region = labels == labels[cy, cx]
    if region[0, :].any() or region[-1, :].any() or region[:, 0].any() or region[:, -1].any():
        raise SegmentError(
            "room is not closed inside this view — zoom out so the whole room is visible, "
            "or increase the door-gap setting"
        )
    region = ndimage.binary_fill_holes(region)

    contours, _ = cv2.findContours(region.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        raise SegmentError("no region found")
    c = max(contours, key=cv2.contourArea)
    approx = cv2.approxPolyDP(c, simplify_px, True)[:, 0, :].astype(float)
    # Contour vertices are pixel *indices* of boundary pixels; the room's true
    # edge is the outer edge of those pixels. Convert to pixel centres (+0.5)
    # and push each edge out by half a pixel — otherwise every room loses a
    # pixel of width and height (≈0.5% of area at 150 dpi).
    pts = [(float(x) + 0.5, float(y) + 0.5) for x, y in approx]
    if orthogonal:
        pts = _snap_orthogonal(pts, tol_deg=4.0)
    pts = _dedupe(pts)
    pts = _offset(pts, 0.5)
    if len(pts) < 3:
        raise SegmentError("could not trace a polygon")
    arr = np.array(pts)
    area = 0.5 * abs(np.dot(arr[:, 0], np.roll(arr[:, 1], -1)) - np.dot(arr[:, 1], np.roll(arr[:, 0], -1)))
    per = float(np.sum(np.hypot(*(np.roll(arr, -1, axis=0) - arr).T)))
    return RoomPolygon(pts, float(area), per)


def _snap_orthogonal(pts, tol_deg: float):
    """Make nearly-horizontal/vertical edges exact (walls are usually orthogonal)."""
    out = [list(p) for p in pts]
    n = len(out)
    tan = np.tan(np.radians(tol_deg))
    for i in range(n):
        a, b = out[i], out[(i + 1) % n]
        dx, dy = b[0] - a[0], b[1] - a[1]
        if abs(dy) <= abs(dx) * tan:  # near-horizontal → share y
            y = (a[1] + b[1]) / 2
            a[1] = b[1] = y
        elif abs(dx) <= abs(dy) * tan:  # near-vertical → share x
            x = (a[0] + b[0]) / 2
            a[0] = b[0] = x
    return [tuple(p) for p in out]


def _offset(pts, d: float):
    """Miter-offset a simple polygon outward by d (orientation-independent)."""
    n = len(pts)
    if n < 3:
        return pts
    area2 = sum(pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1] for i in range(n))
    sign = 1.0 if area2 > 0 else -1.0  # outward normal side depends on winding (y-down image coords)
    out = []
    for i in range(n):
        p0, p1, p2 = pts[i - 1], pts[i], pts[(i + 1) % n]
        normals = []
        for a, b in ((p0, p1), (p1, p2)):
            ex, ey = b[0] - a[0], b[1] - a[1]
            ln = (ex * ex + ey * ey) ** 0.5 or 1.0
            normals.append((sign * ey / ln, -sign * ex / ln))
        (ax, ay), (bx, by) = normals
        denom = 1.0 + ax * bx + ay * by
        if denom < 1e-6:  # hairpin — fall back to one normal
            out.append((p1[0] + ax * d, p1[1] + ay * d))
        else:
            out.append((p1[0] + d * (ax + bx) / denom, p1[1] + d * (ay + by) / denom))
    return out


def _dedupe(pts, eps: float = 0.5):
    out = []
    for p in pts:
        if not out or abs(p[0] - out[-1][0]) > eps or abs(p[1] - out[-1][1]) > eps:
            out.append(p)
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) <= eps and abs(out[0][1] - out[-1][1]) <= eps:
        out.pop()
    return out
