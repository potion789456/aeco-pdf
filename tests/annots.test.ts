import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import { readAnnotations, writeAnnotations, type SavePayload } from "../src/pdf/annots";
import { applyPageOps, simulatePages } from "../src/pdf/pages";
import { caretAt, rangeBetween, searchLines } from "../src/viewer/text/textSelect";
import { parsePageRange } from "../src/shell/pageRange";
import type { Line } from "../src/links/sheetRefs";
import type { Markup, MarkupStyle } from "../src/viewer/model/types";

const style = (o: Partial<MarkupStyle> = {}): MarkupStyle => ({ stroke: "#dc2626", fill: null, width: 1, opacity: 1, ...o });
const base = { author: "Anna", createdAt: Date.UTC(2026, 8, 1), page: 0 };

async function blankPdf(n = 2) {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < n; i++) pdf.addPage([842, 595]);
  return pdf.save();
}

const sample = (): Markup[] => [
  { ...base, id: "r", type: "rect", x: 50, y: 50, w: 100, h: 60, style: style({ fill: "#fde047", fillOpacity: 0.3 }), status: "accepted", history: [{ id: "h1", by: "Ben", from: "none", to: "accepted", at: 5 }], label: "Zone B", fields: { rate: 12 } },
  { ...base, id: "e", type: "ellipse", x: 200, y: 50, w: 80, h: 40, style: style() },
  { ...base, id: "c", type: "cloud", x: 300, y: 200, w: 120, h: 80, style: style() },
  { ...base, id: "l", type: "line", a: { x: 10, y: 10 }, b: { x: 90, y: 90 }, style: style({ arrow: true, arrowStart: true }) },
  { ...base, id: "len", type: "length", a: { x: 10, y: 300 }, b: { x: 210, y: 300 }, style: style() },
  { ...base, id: "p", type: "polyline", points: [{ x: 400, y: 400 }, { x: 500, y: 400 }, { x: 500, y: 500 }], closed: true, style: style() },
  { ...base, id: "i", type: "ink", paths: [[{ x: 1, y: 1 }, { x: 20, y: 30 }, { x: 40, y: 5 }]], style: style() },
  { ...base, id: "hl", type: "highlight", variant: "strikeout", quads: [[{ x: 100, y: 500 }, { x: 200, y: 500 }, { x: 200, y: 512 }, { x: 100, y: 512 }]], content: "delete this", style: style({ opacity: 0.55 }) },
  { ...base, id: "t", type: "text", x: 600, y: 100, w: 200, h: 40, content: "Check fire rating", style: style({ fontSize: 14 }) },
  { ...base, id: "n", type: "note", x: 700, y: 400, content: "Ask the engineer", style: style({ fill: "#fde047" }), page: 1 },
];

const payload = (markups: Markup[]): SavePayload => ({
  markups,
  comments: [{ id: "cm1", markupId: "r", author: "Cara", text: "Agreed", at: Date.UTC(2026, 8, 2) }],
  calibrations: { "0": { unit: "mm", realPerPoint: 100 / 2.8346, label: "1:100" } },
  sheets: { "0": { number: "A-101", source: "manual" } },
  columns: [],
});

test("annots: save → open round-trips every markup kind, comments, status and doc data", async () => {
  const saved = await writeAnnotations(await blankPdf(), payload(sample()));
  const res = await readAnnotations(saved);
  assert.ok(res.base, "annotations are taken out of the working copy");
  const byId = new Map(res.markups.map((m) => [m.id, m]));
  for (const m of sample()) {
    const back = byId.get(m.id);
    if (!back) return assert.fail(`${m.type} did not come back`);
    assert.equal(back.type, m.type);
    assert.equal(back.page, m.page);
  }
  const r = byId.get("r")!;
  assert.equal(r.status, "accepted");
  assert.equal(r.history?.length, 1, "history isn't duplicated by the /State reply");
  assert.equal(r.label, "Zone B");
  assert.deepEqual(r.fields, { rate: 12 });
  assert.equal((byId.get("t") as { content: string }).content, "Check fire rating");
  assert.equal((byId.get("n") as { content: string }).content, "Ask the engineer");
  assert.equal((byId.get("hl") as { variant: string }).variant, "strikeout");
  assert.deepEqual(res.comments.map((c) => [c.markupId, c.author, c.text]), [["r", "Cara", "Agreed"]]);
  assert.equal(res.data?.sheets["0"]?.number, "A-101");
  assert.equal(res.data?.calibrations["0"]?.label, "1:100");

  // The working copy has no editable annotations left → a second read is a no-op.
  const again = await readAnnotations(res.base!);
  assert.equal(again.markups.length, 0);
  assert.equal(again.base, null);
});

test("annots: written annotations are real PDF annotations with appearance streams", async () => {
  const saved = await writeAnnotations(await blankPdf(), payload(sample()));
  const pdf = await PDFDocument.load(saved);
  const subs: string[] = [];
  for (const page of pdf.getPages()) {
    for (const raw of page.node.Annots()?.asArray() ?? []) {
      const d = pdf.context.lookup(raw) as PDFDict;
      const sub = (d.get(PDFName.of("Subtype")) as PDFName).decodeText();
      subs.push(sub);
      if (!d.get(PDFName.of("IRT"))) assert.ok(d.get(PDFName.of("AP")), `${sub} has /AP`);
    }
  }
  for (const s of ["Square", "Circle", "Line", "Polygon", "Ink", "StrikeOut", "FreeText", "Text"]) assert.ok(subs.includes(s), `wrote /${s}`);
});

test("annots: a foreign (Acrobat) square without our private data is imported", async () => {
  const pdf = await PDFDocument.load(await blankPdf(1));
  const ctx = pdf.context;
  const annot = ctx.obj({
    Type: "Annot",
    Subtype: "Square",
    Rect: [100, 100, 300, 200],
    C: [0, 0, 1],
    T: PDFString.of("Acrobat User"),
    Contents: PDFString.of("From Acrobat"),
  });
  const ref = ctx.register(annot);
  pdf.getPage(0).node.set(PDFName.of("Annots"), ctx.obj([ref]) as PDFArray);
  const res = await readAnnotations(await pdf.save());
  assert.equal(res.markups.length, 1);
  const m = res.markups[0]!;
  assert.equal(m.type, "rect");
  assert.equal(m.author, "Acrobat User");
  assert.equal(m.style.stroke.toLowerCase(), "#0000ff");
  const { x, y, w, h } = m as { x: number; y: number; w: number; h: number };
  assert.ok(x >= 99 && y >= 99 && x + w <= 301 && y + h <= 201, "geometry inside /Rect");
});

test("annots: untouched PDF (no annotations) reports nothing to take out", async () => {
  const res = await readAnnotations(await blankPdf(1));
  assert.equal(res.base, null);
  assert.equal(res.markups.length, 0);
  assert.equal(res.data, null);
});

test("pages: simulatePages tracks deletes, inserts and moves", () => {
  const out = simulatePages(3, [{ op: "delete", page: 0 }, { op: "insertBlank", at: 1, width: 1, height: 1 }, { op: "insertPdf", at: 0, source: 0 }, { op: "move", from: 0, to: 4 }, { op: "rotate", page: 0, delta: 90 }], [2]);
  assert.deepEqual(out, [
    { kind: "source", source: 0, index: 1 },
    { kind: "base", index: 1 },
    { kind: "blank" },
    { kind: "base", index: 2 },
    { kind: "source", source: 0, index: 0 },
  ]);
});

test("pages: applyPageOps produces the same page count and rotation", async () => {
  const src = await writeAnnotations(await blankPdf(2), { ...payload([{ ...base, id: "x", type: "rect", x: 1, y: 1, w: 10, h: 10, style: style() }]), comments: [] });
  const { bytes, sources, sourcePages } = await applyPageOps(await blankPdf(3), [{ op: "rotate", page: 1, delta: 90 }, { op: "delete", page: 2 }, { op: "insertPdf", at: 2, source: 0 }], [src]);
  const pdf = await PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(), 4);
  assert.equal(pdf.getPage(1).getRotation().angle, 90);
  assert.deepEqual(sourcePages, [2]);
  assert.equal(sources[0]!.markups.length, 1, "markups in an inserted PDF are lifted out");
  // The inserted pages carry no editable annotation any more (they became markups).
  assert.equal(pdf.getPage(2).node.Annots()?.size() ?? 0, 0);
});

// ── text selection ───────────────────────────────────────────────────────────
function line(str: string, x: number, base: number, h = 10, cw = 6): Line {
  return { str, angle: 0, ux: 1, uy: 0, base, h, starts: [...str].map((_, i) => x + i * cw), ends: [...str].map((_, i) => x + (i + 1) * cw) };
}
const lines = [line("Fire door FD60", 100, 500), line("to stair core", 100, 480)];

test("text: caret, range across two lines, and search", () => {
  const a = caretAt(lines, { x: 100 + 5 * 6 + 1, y: 503 }, 1)!; // in "door"
  assert.deepEqual(a, { line: 0, index: 5 });
  const b = caretAt(lines, { x: 100 + 8 * 6 + 4, y: 483 }, 1)!; // after "to stair"
  assert.deepEqual(b, { line: 1, index: 9 });
  const r = rangeBetween(lines, b, a); // backwards drag
  assert.equal(r.text, "door FD60 to stair");
  assert.equal(r.quads.length, 2);
  assert.equal(caretAt(lines, { x: 10, y: 10 }, 1), null);
  const hits = searchLines(3, lines, "STAIR");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.page, 3);
});

test("extract: page ranges", () => {
  assert.deepEqual(parsePageRange("1-3, 5", 10), [0, 1, 2, 4]);
  assert.deepEqual(parsePageRange("8-", 10), [7, 8, 9]);
  assert.deepEqual(parsePageRange("3,3,99", 5), [2]);
  assert.deepEqual(parsePageRange("", 5), []);
  assert.deepEqual(parsePageRange("2 - 4", 5), [1, 2, 3]);
});
