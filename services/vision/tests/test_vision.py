"""Run: python -m unittest discover -s tests   (or: pytest)"""
from __future__ import annotations

import json
import os
import subprocess
import time
import unittest
from pathlib import Path

import httpx
from PIL import Image

from tests.helpers import b64, blank, outlet_glyph, plan_with_rooms
from vision.auth import AuthError, verify_jwt
from vision.boxes import Detection, nms, sanitize
from vision.detect import run_detection
from vision.imaging import HIGH_RES_TIER, STANDARD_TIER, plan_tiles, resized_size
from vision.providers import AnthropicProvider, ProviderError, TemplateProvider
from vision.prompts import DETECTION_SCHEMA, user_prompt
from vision.segment import SegmentError, segment_room

ROOT = Path(__file__).resolve().parents[3]  # repo root (for the Node JWT interop test)


class Imaging(unittest.TestCase):
    def test_resize_matches_anthropic_docs(self):
        # Worked example from Anthropic's vision-coordinates docs (standard tier).
        self.assertEqual(resized_size(1075, 1520, *STANDARD_TIER), (924, 1307))
        # High-res tier: that A4 page is not resized at all.
        self.assertEqual(resized_size(1075, 1520, *HIGH_RES_TIER), (1075, 1520))
        w, h = resized_size(3840, 2160, *HIGH_RES_TIER)
        self.assertLessEqual(w, 2576)
        self.assertLessEqual(-(-w // 28) * -(-h // 28), 4784)

    def test_tiles_cover_with_overlap(self):
        tiles = plan_tiles(4000, 1500, 1400, 0.15)
        covered = [[False] * 4000 for _ in range(1)]
        xs = sorted({(t.x, t.x + t.w) for t in tiles})
        self.assertEqual(xs[0][0], 0)
        self.assertEqual(max(e for _, e in xs), 4000)
        for (a0, a1), (b0, b1) in zip(xs, xs[1:]):
            self.assertLess(b0, a1, "consecutive tiles must overlap")
        self.assertEqual(plan_tiles(800, 600), [plan_tiles(800, 600)[0]])
        del covered


class Boxes(unittest.TestCase):
    def test_sanitize(self):
        self.assertEqual(sanitize([30, 40, 10, 20], 100, 100), (10.0, 20.0, 30.0, 40.0))  # swapped corners
        self.assertEqual(sanitize([-5, -5, 20, 20], 100, 100), (0.0, 0.0, 20.0, 20.0))  # clamped
        self.assertIsNone(sanitize([10, 10, 11, 11], 100, 100))  # degenerate
        self.assertIsNone(sanitize([0, 0, 100, 100], 100, 100))  # "the whole drawing"
        self.assertIsNone(sanitize([1, 2, 3], 100, 100))
        self.assertIsNone(sanitize(["a", 2, 3, 4], 100, 100))

    def test_nms_per_label(self):
        d = [
            Detection((0, 0, 10, 10), "door", 0.9),
            Detection((1, 1, 11, 11), "door", 0.8),  # duplicate from an overlapping tile
            Detection((1, 1, 11, 11), "window", 0.7),  # different label → kept
        ]
        out = nms(d)
        self.assertEqual([(x.label, x.confidence) for x in out], [("door", 0.9), ("window", 0.7)])


def _claude_reply(detections, stop="end_turn"):
    return {
        "content": [{"type": "text", "text": json.dumps({"detections": detections, "symbol_description": "circle"})}],
        "stop_reason": stop,
        "usage": {"input_tokens": 1200, "output_tokens": 80},
    }


class ClaudeProvider(unittest.IsolatedAsyncioTestCase):
    async def test_request_shape_and_coordinate_rescale(self):
        seen = {}

        def handler(req: httpx.Request):
            seen["headers"] = dict(req.headers)
            seen["body"] = json.loads(req.content)
            # Model answers in the pixel space of the (resized) image it received.
            return httpx.Response(200, json=_claude_reply([{"box": [100, 50, 150, 100], "label": "Door", "confidence": 0.9}]))

        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        p = AnthropicProvider("sk-test", "claude-sonnet-5", client)
        img = blank(5152, 2898)  # large crop → pre-resized to the high-res tier
        out = await p.detect(img, "doors", None)

        body = seen["body"]
        self.assertEqual(seen["headers"]["x-api-key"], "sk-test")
        self.assertEqual(seen["headers"]["anthropic-version"], "2023-06-01")
        self.assertEqual(body["model"], "claude-sonnet-5")
        self.assertEqual(body["output_config"]["format"]["type"], "json_schema")
        self.assertEqual(body["output_config"]["format"]["schema"], DETECTION_SCHEMA)
        image_block, text_block = body["messages"][0]["content"]
        self.assertEqual(image_block["transformations"], {"oversized_image": "error"})
        sent = Image.open(__import__("io").BytesIO(__import__("base64").b64decode(image_block["source"]["data"])))
        self.assertEqual(sent.size, resized_size(5152, 2898, *HIGH_RES_TIER))
        self.assertIn(f"exactly {sent.width} × {sent.height} pixels", text_block["text"])
        # Boxes come back in the caller's pixels.
        k = 5152 / sent.width
        self.assertEqual(len(out), 1)
        for got, exp in zip(out[0].box, (100 * k, 50 * k, 150 * k, 100 * k)):
            self.assertAlmostEqual(got, exp, places=6)
        self.assertEqual(out[0].label, "door")
        self.assertEqual(p.usage.input_tokens, 1200)

    async def test_bad_boxes_dropped_and_errors_mapped(self):
        replies = iter(
            [
                httpx.Response(200, json=_claude_reply([{"box": [1, 2, 3], "label": "x", "confidence": 1}, {"box": [0, 0, 9999, 9999], "label": "x", "confidence": 1}])),
                httpx.Response(200, json=_claude_reply([], stop="max_tokens")),
                httpx.Response(429, json={"error": {}}),
                httpx.Response(200, json={"content": [{"type": "text", "text": "not json"}], "stop_reason": "end_turn"}),
            ]
        )
        client = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: next(replies)))
        p = AnthropicProvider("k", "claude-sonnet-5", client)
        self.assertEqual(await p.detect(blank(400, 300), "doors", None), [])
        with self.assertRaisesRegex(ProviderError, "ran out of output tokens"):
            await p.detect(blank(400, 300), "doors", None)
        with self.assertRaises(ProviderError) as ctx:
            await p.detect(blank(400, 300), "doors", None)
        self.assertEqual(ctx.exception.status, 429)
        with self.assertRaisesRegex(ProviderError, "non-JSON"):
            await p.detect(blank(400, 300), "doors", None)

    def test_prompt_states_exact_size_and_exemplar(self):
        t = user_prompt("smoke detectors.", 1400, 900, True)
        self.assertIn('"smoke detectors"', t)
        self.assertIn("exactly 1400 × 900 pixels", t)
        self.assertIn("FIRST image is an example", t)


class Tiling(unittest.IsolatedAsyncioTestCase):
    async def test_tile_offsets_and_dedupe(self):
        """Symbols are found per tile, mapped back to crop pixels, and de-duplicated across overlaps."""
        import numpy as np
        from scipy import ndimage

        class BlobProvider:  # stands in for Claude: boxes every complete dark blob it can see
            name = "blobs"
            calls = 0

            async def detect(self, image, query, exemplar):
                BlobProvider.calls += 1
                ink = np.asarray(image.convert("L")) < 128
                lab, _ = ndimage.label(ink)
                out = []
                for sl in ndimage.find_objects(lab):
                    y, x = sl
                    touches = x.start == 0 or y.start == 0 or x.stop == image.width or y.stop == image.height
                    if not touches:  # a model can't recognise half a symbol
                        out.append(Detection((x.start, y.start, x.stop, y.stop), "blob", 0.9))
                return out

        from PIL import ImageDraw

        img = blank(1600, 700)
        d = ImageDraw.Draw(img)
        squares = [(100, 100), (560, 300), (1300, 500)]  # (560,300) straddles the first tile edge at 600
        for x, y in squares:
            d.rectangle([x, y, x + 60, y + 60], fill="black")
        res = await run_detection(BlobProvider(), img, "blob", tile_px=600)
        self.assertGreater(res.tiles, 1)
        got = sorted((round(b.box[0]), round(b.box[1])) for b in res.detections)
        self.assertEqual(got, squares, "each symbol exactly once, in crop pixels")

    async def test_run_detection_template_end_to_end(self):
        glyph = outlet_glyph()
        img = blank(1200, 700)
        spots = [(100, 100), (500, 120), (900, 400), (300, 550)]
        for x, y in spots:
            img.paste(glyph, (x, y))
        img.paste(glyph.rotate(90, expand=True), (700, 600 - 50))  # rotated copy
        res = await run_detection(TemplateProvider(), img, "outlet", glyph)
        found = sorted((round(d.box[0]), round(d.box[1])) for d in res.detections)
        self.assertEqual(len(found), 5, found)
        for x, y in spots:
            self.assertIn((x, y), found)
        self.assertTrue(all(d.label == "outlet" for d in res.detections))


class Segmentation(unittest.TestCase):
    def test_room_polygon_closes_door_gap_and_ignores_furniture(self):
        img, rooms = plan_with_rooms()
        poly = segment_room(img, (300, 300), gap_px=48)
        x0, y0, x1, y1 = rooms["A_inner"]
        expected = (x1 - x0) * (y1 - y0)
        self.assertAlmostEqual(poly.area_px / expected, 1.0, delta=0.03)
        xs = [p[0] for p in poly.points]
        ys = [p[1] for p in poly.points]
        self.assertLess(abs(min(xs) - x0), 4)
        self.assertLess(abs(max(xs) - x1), 4)
        self.assertLess(abs(min(ys) - y0), 4)
        self.assertLess(abs(max(ys) - y1), 4)
        self.assertLessEqual(len(poly.points), 8, "simplified to a few vertices, furniture ignored")

    def test_too_small_gap_merges_rooms(self):
        img, rooms = plan_with_rooms()
        poly = segment_room(img, (300, 300), gap_px=10)  # 40 px door stays open → both rooms
        a = (rooms["A_inner"][2] - rooms["A_inner"][0]) * (rooms["A_inner"][3] - rooms["A_inner"][1])
        self.assertGreater(poly.area_px, a * 1.5)

    def test_errors(self):
        img, _ = plan_with_rooms()
        with self.assertRaisesRegex(SegmentError, "outside the image"):
            segment_room(img, (5000, 10))
        with self.assertRaisesRegex(SegmentError, "not closed"):
            segment_room(img, (20, 20), gap_px=12)  # outside the building → touches the border


class Auth(unittest.TestCase):
    def test_interop_with_node_signer(self):
        """A token minted by server/jwt.js (Node) must verify here."""
        js = ROOT / "server" / "jwt.js"
        code = f'import("{js.as_posix()}").then(m => console.log(m.signJwt({{sub:"u1",name:"Anna",role:"Architect"}}, "s3cret", 60)))'
        try:
            token = subprocess.run(["node", "-e", code], capture_output=True, text=True, check=True).stdout.strip()
        except (FileNotFoundError, subprocess.CalledProcessError):
            self.skipTest("node not available")
        claims = verify_jwt(token, "s3cret")
        self.assertEqual((claims["name"], claims["role"]), ("Anna", "Architect"))
        with self.assertRaisesRegex(AuthError, "bad signature"):
            verify_jwt(token, "other")

    def test_rejects(self):
        with self.assertRaisesRegex(AuthError, "malformed"):
            verify_jwt("abc", "s")
        import base64 as b

        def seg(o):
            return b.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("=")

        none = f'{seg({"alg": "none"})}.{seg({"sub": "x", "exp": time.time() + 99})}.'
        with self.assertRaisesRegex(AuthError, "unsupported alg"):
            verify_jwt(none, "s")


class Server(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.environ.pop("ANTHROPIC_API_KEY", None)
        from fastapi.testclient import TestClient

        import server

        cls.server = server
        cls.client = TestClient(server.app)

    def token(self):
        import hashlib
        import hmac
        import base64 as b

        def seg(o):
            return b.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("=")

        h, p = seg({"alg": "HS256", "typ": "JWT"}), seg({"sub": f"t{time.time_ns()}", "name": "Test", "exp": time.time() + 600})
        sig = b.urlsafe_b64encode(hmac.new(self.server.JWT_SECRET.encode(), f"{h}.{p}".encode(), hashlib.sha256).digest()).decode().rstrip("=")
        return f"{h}.{p}.{sig}"

    def base(self, img, **kw):
        return {"room": "r", "page": 0, "pdfBox": {"minX": 0, "minY": 0, "maxX": 100, "maxY": 100}, "dpi": 200, "imagePngBase64": b64(img), **kw}

    def test_auth_required(self):
        r = self.client.post("/api/detect", json=self.base(blank(50, 50), query="doors"))
        self.assertEqual(r.status_code, 401)

    def test_detect_template_via_api(self):
        glyph = outlet_glyph()
        img = blank(600, 400)
        for x, y in [(50, 50), (300, 200), (500, 300)]:
            img.paste(glyph, (x, y))
        r = self.client.post(
            "/api/detect",
            json=self.base(img, query="outlet", exemplarPngBase64=b64(glyph), provider="template"),
            headers={"Authorization": f"Bearer {self.token()}"},
        )
        self.assertEqual(r.status_code, 200, r.text)
        data = r.json()
        self.assertEqual((data["imageWidth"], data["imageHeight"], data["provider"]), (600, 400, "template"))
        self.assertEqual(sorted(tuple(map(round, d["box"][:2])) for d in data["detections"]), [(50, 50), (300, 200), (500, 300)])

    def test_claude_without_key_is_503(self):
        r = self.client.post("/api/detect", json=self.base(blank(50, 50), query="doors", provider="claude"), headers={"Authorization": f"Bearer {self.token()}"})
        self.assertEqual(r.status_code, 503)

    def test_segment_room_via_api(self):
        img, rooms = plan_with_rooms()
        r = self.client.post(
            "/api/segment-room",
            json=self.base(img, click=[600, 300], gapPx=48),
            headers={"Authorization": f"Bearer {self.token()}"},
        )
        self.assertEqual(r.status_code, 200, r.text)
        x0, y0, x1, y1 = rooms["B_inner"]
        self.assertAlmostEqual(r.json()["areaPx"] / ((x1 - x0) * (y1 - y0)), 1.0, delta=0.03)
        bad = self.client.post("/api/segment-room", json=self.base(img, click=[20, 20]), headers={"Authorization": f"Bearer {self.token()}"})
        self.assertEqual(bad.status_code, 422)
        self.assertIn("not closed", bad.json()["detail"])

    def test_validation_and_rate_limit(self):
        tok = self.token()
        r = self.client.post("/api/detect", json={"room": "r"}, headers={"Authorization": f"Bearer {tok}"})
        self.assertEqual(r.status_code, 422)
        codes = [
            self.client.post("/api/segment-room", json=self.base(blank(40, 40), click=[5, 5]), headers={"Authorization": f"Bearer {tok}"}).status_code
            for _ in range(self.server.RATE_PER_MINUTE + 2)
        ]
        self.assertIn(429, codes)


if __name__ == "__main__":
    unittest.main()
