import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";
import { flattenPdf } from "../src/pdf/flatten";
import { buildRows } from "../src/viewer/model/takeoff";
import { DocStore } from "../src/viewer/model/store";
import type { HyperlinkMarkup, Markup, RectMarkup } from "../src/viewer/model/types";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, decodePDFRawStream } from "pdf-lib";

const style = { stroke: "#e11d48", fill: "#e11d48", fillOpacity: 0.2, width: 1, opacity: 1, dash: "solid" as const };
const rect = (id: string, page = 0, x = 100): RectMarkup => ({ id, type: "rect", page, author: "Anna", createdAt: 1, style, x, y: 100, w: 50, h: 40 });
const link = (id: string, page: number, target: number): HyperlinkMarkup => ({
  id,
  type: "hyperlink",
  page,
  author: "Anna",
  createdAt: 1,
  style: { ...style, opacity: 0 },
  quad: [
    { x: 10, y: 10 },
    { x: 60, y: 10 },
    { x: 60, y: 22 },
    { x: 10, y: 22 },
  ],
  target: { page: target, sheet: "A-201", detail: "4" },
  text: "4/A-201",
  origin: { kind: "auto-link", engine: "batch-link:detail", runId: "r", requestedBy: "Anna" },
});

// ── status workflow ─────────────────────────────────────────────────────────
test("setStatus writes status + a history event in one undo step", () => {
  const doc = new DocStore(new Y.Doc());
  doc.addMarkups([rect("a"), rect("b")]);
  assert.equal(doc.setStatus(["a", "b"], "accepted", "Ben", 1000), 2);
  assert.equal(doc.setStatus(["a"], "accepted", "Ben", 1001), 0, "no-op when unchanged");
  doc.setStatus(["a"], "completed", "Cara", 2000);
  const a = doc.markup("a")!;
  assert.equal(a.status, "completed");
  assert.deepEqual(
    a.history!.map((h) => `${h.by}:${h.from}→${h.to}`),
    ["Ben:none→accepted", "Cara:accepted→completed"],
  );
  doc.undo();
  assert.equal(doc.markup("a")!.status, "accepted");
  assert.equal(doc.markup("a")!.history!.length, 1, "undo removes the event with the status");
});

test("history survives concurrent status changes (one key per event)", () => {
  const ya = new Y.Doc();
  const yb = new Y.Doc();
  const a = new DocStore(ya);
  const b = new DocStore(yb);
  a.addMarkup(rect("m"));
  Y.applyUpdate(yb, Y.encodeStateAsUpdate(ya), "remote");
  // Offline edits on both sides, then exchange.
  const ua: unknown[] = [];
  const ub: unknown[] = [];
  ya.on("update", (u: unknown, o: unknown) => o !== "remote" && ua.push(u));
  yb.on("update", (u: unknown, o: unknown) => o !== "remote" && ub.push(u));
  a.setStatus(["m"], "completed", "Anna", 10);
  b.setStatus(["m"], "rejected", "Ben", 11);
  ub.forEach((u) => Y.applyUpdate(ya, u as never, "remote"));
  ua.forEach((u) => Y.applyUpdate(yb, u as never, "remote"));
  for (const d of [a, b]) assert.deepEqual(d.markup("m")!.history!.map((h) => h.by), ["Anna", "Ben"]);
});

test("takeoff rows carry status and skip hyperlinks", () => {
  const doc = new DocStore(new Y.Doc());
  doc.addMarkups([rect("a"), link("l", 0, 1)]);
  doc.setStatus(["a"], "void", "Ben", Date.UTC(2026, 8, 28));
  const rows = buildRows({ markups: doc.allMarkups(), calibration: () => undefined, columns: [], comments: new Map(), units: "metric" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.statusLabel, "Void");
  assert.match(rows[0]!.statusBy, /^Ben · /);
});

test("sheet index: manual numbers survive regeneration; clearPage keeps links", () => {
  const doc = new DocStore(new Y.Doc());
  doc.mergeSheetIndex(new Map([[0, { number: "A-101", source: "titleblock" as const }]]));
  doc.setSheetNumber(1, "A-201");
  doc.mergeSheetIndex(new Map([[1, { number: "X-999", source: "titleblock" as const }]]));
  assert.equal(doc.sheet(1)!.number, "A-201");
  doc.addMarkups([rect("a"), link("l", 0, 1)]);
  doc.clearPage(0);
  assert.deepEqual(doc.markupsOnPage(0).map((m) => m.id), ["l"]);
  assert.equal(doc.pickAt(0, { x: 30, y: 15 }, 0.1)?.id, "l", "whole link quad is clickable");
  assert.equal(doc.removeLinks([0]), 1);
});

// ── flatten ─────────────────────────────────────────────────────────────────
async function twoPagePdf(rotate = 0) {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 2; i++) {
    const p = pdf.addPage([600, 400]);
    p.drawText(`Sheet ${i + 1}`, { x: 20, y: 360, size: 14 });
    if (rotate) p.setRotation({ type: "degrees" as never, angle: rotate } as never);
  }
  return pdf.save();
}

function pageContent(pdf: PDFDocument, i: number): string {
  const node = pdf.getPage(i).node;
  const c = node.Contents();
  const refs = c instanceof PDFArray ? c.asArray() : [c];
  return refs
    .map((r) => {
      const s = pdf.context.lookup(r as PDFRef) as PDFRawStream;
      return Buffer.from(decodePDFRawStream(s).decode()).toString("latin1");
    })
    .join("\n");
}

test("flatten: vectors appended in q…Q wrapper, rejected/void skipped, links native", async () => {
  const src = await twoPagePdf();
  const cal = { unit: "mm" as const, realPerPoint: 35.28, label: "1:100" };
  const markups: Markup[] = [
    rect("a"),
    { ...rect("r", 0, 300), status: "rejected" },
    { ...rect("v", 0, 400), status: "void" },
    { ...rect("c", 0, 200), status: "completed" },
    { id: "cl", type: "cloud", page: 0, author: "A", createdAt: 1, style: { ...style, fill: null }, x: 50, y: 200, w: 90, h: 36 },
    { id: "p", type: "polyline", page: 0, author: "A", createdAt: 1, style: { ...style, fill: null, dash: "dashed", arrow: true }, points: [{ x: 10, y: 300 }, { x: 200, y: 300 }], closed: false },
    link("l", 0, 1),
  ];
  const { bytes, stats } = await flattenPdf(src, [{ page: 0, markups, calibration: cal }], { links: true, labels: true, onlyMarkedPages: false });
  assert.deepEqual(stats, { flattened: 4, skippedByStatus: 2, links: 1, pages: 2 });

  const out = await PDFDocument.load(bytes);
  const content = pageContent(out, 0);
  assert.match(content.trimStart(), /^q\b/, "original content wrapped");
  assert.match(content, /\nQ\n/);
  // Kept rects at x=100 and x=200; rejected (300) and void (400) are absent.
  assert.match(content, /\b100 100 m\b/);
  assert.match(content, /\b200 100 m\b/);
  assert.doesNotMatch(content, /\b300 100 m\b/);
  assert.doesNotMatch(content, /\b400 100 m\b/);
  assert.match(content, /\bc\b/, "cloud scallops are Béziers");
  assert.match(content, /\[4 2\.5\] 0 d/, "dashed pattern scales with width");
  assert.match(content, /\/AecoF-?\d* 7 Tf/, "measurement label text");
  assert.match(content, /<[0-9A-F]+> Tj/i);

  const annots = out.getPage(0).node.Annots()!;
  assert.equal(annots.size(), 1);
  const a = out.context.lookup(annots.get(0)) as PDFDict;
  assert.equal(a.get(PDFName.of("Subtype"))!.toString(), "/Link");
  const dest = a.get(PDFName.of("Dest")) as PDFArray;
  assert.equal(dest.get(0)!.toString(), out.getPage(1).ref.toString());
  assert.equal(pageContent(out, 1).includes("Aeco"), false, "untouched page untouched");
});

test("flatten: only marked pages drops the rest and links to them", async () => {
  const src = await twoPagePdf();
  const { bytes, stats } = await flattenPdf(src, [{ page: 0, markups: [rect("a"), link("l", 0, 1)] }], { links: true, labels: false, onlyMarkedPages: true });
  const out = await PDFDocument.load(bytes);
  assert.equal(out.getPageCount(), 1);
  assert.equal(stats.links, 0);
  assert.equal(out.getPage(0).node.Annots()?.size() ?? 0, 0);
});

test("flatten: labels read upright on a rotated page", async () => {
  const src = await twoPagePdf(90);
  const cal = { unit: "mm" as const, realPerPoint: 35.28, label: "1:100" };
  const { bytes } = await flattenPdf(src, [{ page: 0, markups: [rect("a")], calibration: cal }], { links: false, labels: true, onlyMarkedPages: false });
  const content = pageContent(await PDFDocument.load(bytes), 0);
  // /Rotate 90: viewer +x is PDF +y, viewer up is PDF −x → Tm = [0 1 -1 0 …].
  assert.match(content, /\b0 1 -1 0 [\d.-]+ [\d.-]+ Tm/);
});
