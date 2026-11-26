"""Box utilities: validation/clamping and non-maximum suppression."""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Detection:
    box: tuple[float, float, float, float]  # x_min, y_min, x_max, y_max in crop pixels
    label: str
    confidence: float
    source: str = "model"
    extra: dict = field(default_factory=dict)

    def to_json(self) -> dict:
        return {
            "box": [round(v, 2) for v in self.box],
            "label": self.label,
            "confidence": round(self.confidence, 3),
            "source": self.source,
        }


def area(b) -> float:
    return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])


def iou(a, b) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = area(a) + area(b) - inter
    return inter / union if union > 0 else 0.0


def sanitize(box, width: int, height: int, min_px: float = 2.0, max_frac: float = 0.6):
    """Order corners, clamp to the image, reject degenerate or whole-image boxes.

    Models occasionally return swapped corners, boxes spilling past the edge, or
    a box around the entire crop ("the drawing contains doors") — all handled here.
    """
    if not isinstance(box, (list, tuple)) or len(box) != 4:
        return None
    try:
        x1, y1, x2, y2 = (float(v) for v in box)
    except (TypeError, ValueError):
        return None
    x1, x2 = sorted((x1, x2))
    y1, y2 = sorted((y1, y2))
    x1, x2 = max(0.0, x1), min(float(width), x2)
    y1, y2 = max(0.0, y1), min(float(height), y2)
    if x2 - x1 < min_px or y2 - y1 < min_px:
        return None
    if area((x1, y1, x2, y2)) > max_frac * width * height:
        return None
    return (x1, y1, x2, y2)


def nms(dets: list[Detection], threshold: float = 0.5) -> list[Detection]:
    """Greedy NMS per label (merges duplicates from overlapping tiles)."""
    out: list[Detection] = []
    for d in sorted(dets, key=lambda d: d.confidence, reverse=True):
        if all(o.label.lower() != d.label.lower() or iou(o.box, d.box) < threshold for o in out):
            out.append(d)
    return out
