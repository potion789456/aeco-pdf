"""Prompt + JSON schema for zero-shot symbol detection on drawing crops.

Three layers make the output machine-safe:
  1. Structured outputs (`output_config.format = json_schema`): the API itself
     constrains decoding to this schema, so the reply always parses.
  2. The prompt states the coordinate system *and the exact pixel size of the
     image the model sees* (we pre-resize, so this is exact — see imaging.py).
  3. Server-side validation (boxes.sanitize) clamps/rejects anything odd.
"""
from __future__ import annotations

# JSON Schema for structured outputs. Note: Claude's structured outputs don't
# enforce minItems/maxItems/minimum/maximum, so those rules live in the
# descriptions and are enforced again in boxes.sanitize().
DETECTION_SCHEMA: dict = {
    "type": "object",
    "properties": {
        "detections": {
            "type": "array",
            "description": "Every instance found. Empty array if there are none.",
            "items": {
                "type": "object",
                "properties": {
                    "box": {
                        "type": "array",
                        "items": {"type": "number"},
                        "description": "Exactly 4 numbers [x_min, y_min, x_max, y_max]: absolute pixel coordinates in "
                        "THIS image, origin at the top-left corner, x to the right, y downward. Tight around the symbol.",
                    },
                    "label": {
                        "type": "string",
                        "description": "Short lowercase name of what was found, e.g. 'door', 'double door', 'smoke detector'.",
                    },
                    "confidence": {
                        "type": "number",
                        "description": "0.0–1.0: how sure you are this is a genuine instance (not a legend entry or similar-looking symbol).",
                    },
                },
                "required": ["box", "label", "confidence"],
                "additionalProperties": False,
            },
        },
        "symbol_description": {
            "type": "string",
            "description": "One sentence: how the requested object is drawn on this sheet (the visual cue you matched).",
        },
    },
    "required": ["detections", "symbol_description"],
    "additionalProperties": False,
}

SYSTEM_PROMPT = """You are a precise visual detector for architectural, engineering and construction (AECO) drawings: \
floor plans, reflected ceiling plans, MEP layouts, data-centre white-space layouts and sections, rendered as black-and-white \
or colour line art from CAD/BIM.

Your job is object detection, not description. For the object type the user asks for:
- Find EVERY instance visible in the image, including ones cut off at the image edge.
- Return one tight axis-aligned bounding box per instance, in absolute pixel coordinates of the image you are given \
(origin top-left, x rightward, y downward). Never use normalized or percentage coordinates.
- Enclose the symbol itself (e.g. a door's leaf and swing arc; a smoke detector's circle), not its text tag or leader line.
- Do NOT report symbols inside legends/keys, schedules, title blocks, north arrows or detail callouts.
- Do NOT report objects of a different type that merely look similar; lower the confidence when unsure instead of guessing.
- If there are no instances, return an empty detections array.

Drawing conventions that help:
- Door: a gap in a wall with a leaf line and a quarter-circle swing arc (double doors: two leaves/arcs; sliding: offset parallel lines).
- Window: a thin multi-line segment within a wall line.
- Smoke/heat detector: small circle (often with 'S', 'SD' or 'H'); sprinkler head: small circle or dot, sometimes with a cross.
- Power outlet / socket: small circle or semicircle with two short parallel lines, usually against a wall.
- Server rack / cabinet: repeated equal rectangles in rows (often 600×1200 mm), frequently between hot/cold aisle lines.
- WC / basin / urinal: standard sanitary outlines."""


def user_prompt(query: str, width: int, height: int, has_exemplar: bool) -> str:
    q = query.strip().rstrip(".")
    lines = [
        f'Find all instances of: "{q}".',
        f"The drawing image is exactly {width} × {height} pixels. Every box must lie within x ∈ [0, {width}] and y ∈ [0, {height}].",
        "Return each as box = [x_min, y_min, x_max, y_max] in pixel coordinates of this image.",
    ]
    if has_exemplar:
        lines.append(
            "The FIRST image is an example crop of exactly one instance as drawn on this sheet — use it as the visual "
            "template. Detect in the SECOND image only."
        )
    lines.append("Be exhaustive: scan the image systematically left-to-right, top-to-bottom before answering.")
    return "\n".join(lines)
