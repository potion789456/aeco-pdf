// npx tsx --test tests/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { cropPixelToPdf, pdfToCropPixel, translateAIBoxToPDFSpace, translatePolygonToPDFSpace, type CropFrame } from "../src/ai/coords";
import { AI_AUTHOR, insertDetections, insertRoom } from "../src/ai/autoMarkup";
import { DocStore } from "../src/viewer/model/store";
import type { Matrix } from "../src/viewer/geometry";

const H = 1684; // A1 landscape height in pt
const s = 200 / 72; // 200 dpi
// Unrotated page: pdf.js view transform at scale 1 is a y-flip.
const flat: CropFrame = { scale: s, viewBox: { minX: 100, minY: 200, maxX: 400, maxY: 500 }, viewTransform: [1, 0, 0, -1, 0, H] as Matrix };

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("crop origin maps to the crop box's top-left in PDF space", () => {
  const p = cropPixelToPdf(flat, 0, 0);
  near(p.x, 100);
  near(p.y, H - 200); // view y-down → PDF y-up
});

test("translateAIBoxToPDFSpace: 200 dpi pixels → points, y flipped, crop origin added", () => {
  // A 10 × 20 pt symbol whose top-left is 30 pt right / 40 pt down from the crop origin.
  const b = translateAIBoxToPDFSpace([30 * s, 40 * s, 40 * s, 60 * s], flat);
  near(b.minX, 130);
  near(b.maxX, 140);
  near(b.maxY, H - 240); // top edge
  near(b.minY, H - 260); // bottom edge
});

test("rotated sheet (90°): pixel x-extent becomes PDF y-extent", () => {
  const rot: CropFrame = { scale: s, viewBox: { minX: 0, minY: 0, maxX: 500, maxY: 500 }, viewTransform: [0, 1, 1, 0, 0, 0] as Matrix };
  const b = translateAIBoxToPDFSpace([0, 0, 50 * s, 10 * s], rot); // 50 wide × 10 tall in pixels
  near(b.maxX - b.minX, 10);
  near(b.maxY - b.minY, 50);
});

test("pdf ⇄ pixel round trip (used for room-tool clicks)", () => {
  for (const f of [flat, { ...flat, viewTransform: [0, -1, -1, 0, 900, 700] as Matrix }]) {
    const px = pdfToCropPixel(f, { x: 123.4, y: 567.8 });
    const back = cropPixelToPdf(f, px.x, px.y);
    near(back.x, 123.4, 1e-9);
    near(back.y, 567.8, 1e-9);
  }
  const poly = translatePolygonToPDFSpace([[0, 0], [s * 10, 0], [s * 10, s * 10]], flat);
  near(poly[1]!.x, 110);
});

test("insertDetections: preset, metadata, confidence filter, one undo step, re-run dedupe", () => {
  const doc = new DocStore(new Y.Doc());
  const dets = [
    { box: [30 * s, 40 * s, 40 * s, 60 * s] as [number, number, number, number], label: "door", confidence: 0.92, source: "m" },
    { box: [100 * s, 40 * s, 110 * s, 60 * s] as [number, number, number, number], label: "door", confidence: 0.81, source: "m" },
    { box: [200 * s, 40 * s, 210 * s, 60 * s] as [number, number, number, number], label: "door", confidence: 0.1, source: "m" },
  ];
  const r = insertDetections(doc, dets, { page: 0, frame: flat, query: "Doors", engine: "claude-sonnet-5", requestedBy: "Anna" });
  assert.equal(r.ids.length, 2);
  assert.equal(r.skippedLowConfidence, 1);
  const ms = doc.markupsOnPage(0);
  assert.equal(ms.length, 2);
  const m = ms[0]!;
  assert.equal(m.author, AI_AUTHOR);
  assert.equal(m.subject, "AI · Doors");
  assert.equal(m.presetId, "builtin:ai-detection");
  assert.equal(m.style.fill, "#facc15");
  assert.equal(m.label, "door · 92%");
  assert.deepEqual({ ...m.origin, runId: "x" }, { kind: "ai-detect", engine: "claude-sonnet-5", query: "doors", confidence: 0.92, runId: "x", requestedBy: "Anna" });
  assert.ok(m.type === "rect" && Math.abs(m.x - 130) < 1e-9 && Math.abs(m.w - 10) < 1e-9);
  assert.ok(doc.presetList().some((p) => p.id === "builtin:ai-detection"), "preset ensured in the shared chest");

  // Running the same query again doesn't duplicate.
  const again = insertDetections(doc, dets, { page: 0, frame: flat, query: "doors", engine: "claude-sonnet-5", requestedBy: "Anna" });
  assert.equal(again.ids.length, 0);
  assert.equal(again.skippedDuplicates, 2);

  // One Ctrl+Z removes the whole run.
  doc.undo();
  assert.equal(doc.markupsOnPage(0).length, 0);
});

test("insertRoom: closed polygon with the AI Room preset", () => {
  const doc = new DocStore(new Y.Doc());
  const m = insertRoom(doc, [[0, 0], [100 * s, 0], [100 * s, 50 * s], [0, 50 * s]], { page: 0, frame: flat, requestedBy: "Ben" })!;
  assert.equal(m.closed, true);
  assert.equal(m.points.length, 4);
  assert.equal(m.presetId, "builtin:ai-room");
  assert.equal(m.origin?.kind, "ai-room");
  assert.equal(doc.markupsOnPage(0).length, 1);
});
