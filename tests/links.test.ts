import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildLines,
  buildSheetIndex,
  packRuns,
  parsePage,
  resolveRefs,
  sheetKey,
  unpackRuns,
  type PageFrame,
  type TextRun,
} from "../src/links/sheetRefs";

/** A pdf.js-like text run: `s` at (x, y), font size `size`, rotated `deg` (PDF user space, y-up). */
function run(s: string, x: number, y: number, size = 10, deg = 0): TextRun {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const n = Math.sin(r);
  return { s, t: [size * c, size * n, -size * n, size * c, x, y], w: s.length * size * 0.6, h: size };
}
// A 1000 × 700 pt landscape sheet, unrotated: view = (x, 700 - y).
const FRAME: PageFrame = { viewTransform: [1, 0, 0, -1, 0, 700], width: 1000, height: 700 };
const bbox = (q: number[]) => ({
  x0: Math.min(q[0]!, q[2]!, q[4]!, q[6]!),
  x1: Math.max(q[0]!, q[2]!, q[4]!, q[6]!),
  y0: Math.min(q[1]!, q[3]!, q[5]!, q[7]!),
  y1: Math.max(q[1]!, q[3]!, q[5]!, q[7]!),
});

test("keyword reference with exact sub-string quad", () => {
  const p = parsePage(0, [run("SEE SHEET A-201 FOR DETAILS", 100, 100)], FRAME);
  const r = p.refs.find((x) => x.sheet === "A-201")!;
  assert.equal(r.kind, "keyword");
  assert.equal(r.text, "SEE SHEET A-201");
  const b = bbox(r.quad);
  // "SEE SHEET A-201" = 15 chars × 6 pt, starting at x=100; padded 1.2 pt each side.
  assert.ok(Math.abs(b.x0 - 98.8) < 0.01 && Math.abs(b.x1 - (100 + 90 + 1.2)) < 0.01, JSON.stringify(b));
  assert.ok(b.y0 < 100 && b.y1 > 108);
});

test("runs split mid-reference are joined into one line", () => {
  const p = parsePage(0, [run("DETAIL 4/", 100, 200), run("M-200", 100 + 9 * 6, 200)], FRAME);
  const r = p.refs[0]!;
  assert.equal(r.kind, "detail");
  assert.equal(r.detail, "4");
  assert.equal(r.sheet, "M-200");
  assert.equal(r.text, "DETAIL 4/M-200");
});

test("lower-case and gap-separated words", () => {
  const lines = buildLines([run("refer", 10, 10), run("to", 10 + 5 * 6 + 4, 10), run("dwg A1.02", 10 + 7 * 6 + 8, 10)]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]!.str, "refer to dwg A1.02");
  const p = parsePage(0, [run("refer to dwg A1.02", 10, 10)], FRAME);
  assert.equal(p.refs[0]!.sheet, "A1.02");
});

test("rotated (vertical) text gives a rotated quad", () => {
  const p = parsePage(0, [run("SEE A-301", 500, 100, 10, 90)], FRAME);
  const r = p.refs.find((x) => x.sheet === "A-301")!;
  const b = bbox(r.quad);
  assert.ok(b.y1 - b.y0 > b.x1 - b.x0, "tall, not wide");
  assert.ok(b.x0 < 500 && b.x1 > 490 - 3, JSON.stringify(b)); // text extends to the left of x (up-rotated)
  assert.equal(r.text, "SEE A-301");
  assert.ok(b.y0 > 100 - 3 && b.y0 < 100 && b.y1 > 100 + 9 * 6 && b.y1 < 100 + 9 * 6 + 3, JSON.stringify(b));
});

test("detail bubble: number stacked above a sheet number", () => {
  const p = parsePage(0, [run("5", 303, 520, 8), run("A-501", 292, 505, 8)], FRAME);
  const r = p.refs.find((x) => x.sheet === "A-501")!;
  assert.equal(r.kind, "bubble");
  assert.equal(r.detail, "5");
  const b = bbox(r.quad);
  assert.ok(b.y1 > 528 && b.y0 < 505, "covers both lines");
});

test("numeric and page references need a verb", () => {
  const p = parsePage(0, [run("SEE SHEET 03", 10, 10), run("SHEET 3 OF 12", 10, 40), run("see page 2", 10, 70)], FRAME);
  const nums = p.refs.filter((r) => r.num !== undefined);
  assert.deepEqual(
    nums.map((r) => [r.num, !!r.isPage]),
    [
      [3, false],
      [2, true],
    ],
  );
});

test("title-block candidate: big, bottom-right, next to SHEET NO.", () => {
  const runs = [
    run("A-201", 100, 400, 10), // a reference in the drawing area
    run("SHEET NO.", 880, 70, 6),
    run("A-101", 880, 40, 22),
  ];
  const p = parsePage(0, runs, FRAME);
  assert.equal(p.candidates[0]!.sheet, "A-101");
});

test("packing round-trips", () => {
  const runs = [run("A-101", 1, 2), run("x\u0001y", 3, 4, 7, 90)];
  const back = unpackRuns(packRuns(runs));
  assert.equal(back[0]!.s, "A-101");
  assert.equal(back[1]!.s, "x y");
  assert.deepEqual([...back[1]!.t].map((v) => +v.toFixed(6)), [...runs[1]!.t].map((v) => +v.toFixed(6)));
});

test("sheet index + resolution: only real sheets, no self links, no room tags", () => {
  const tb = (n: string) => [run("SHEET NO.", 880, 70, 6), run(n, 880, 40, 22)];
  const p0 = parsePage(0, [...tb("A-101"), run("SEE SHEET A-201", 100, 300), run("OFFICE B-101", 100, 250), run("4/A-501", 100, 200)], FRAME);
  const p1 = parsePage(1, [...tb("A-201"), run("SEE SHEET 03", 100, 300)], FRAME);
  const p2 = parsePage(2, [...tb("A-501"), run("REFER TO A-101", 100, 300)], FRAME);
  const index = buildSheetIndex([p0, p1, p2], {}, 3);
  assert.deepEqual([...index].map(([p, s]) => [p, s.number]), [
    [0, "A-101"],
    [1, "A-201"],
    [2, "A-501"],
  ]);
  const { links, selfRefs } = resolveRefs([p0, p1, p2], index, 3);
  const summary = links.map((l) => `${l.page}:${l.text}->${l.target.page}${l.target.detail ? `#${l.target.detail}` : ""}`);
  assert.deepEqual(summary.sort(), ["0:4/A-501->2#4", "0:SEE SHEET A-201->1", "1:SEE SHEET 03->2", "2:REFER TO A-101->0"].sort());
  assert.ok(selfRefs >= 3, "title-block numbers are self references");
});

test("bookmarks beat title-block guesses; duplicates go to the strongest page", () => {
  const p0 = parsePage(0, [run("A-101", 880, 40, 22)], FRAME);
  const p1 = parsePage(1, [run("A-101", 880, 40, 30), run("A-102", 100, 600, 12)], FRAME);
  const idx = buildSheetIndex([p0, p1], { outline: [{ title: "A-100 Cover", page: 0 }] }, 2);
  assert.equal(idx.get(0)!.number, "A-100");
  assert.equal(idx.get(0)!.title, "Cover");
  assert.equal(idx.get(1)!.number, "A-101");
  assert.equal(sheetKey("a 101"), sheetKey("A-101"));
  assert.notEqual(sheetKey("A1.01"), sheetKey("A101"));
});

test("ISO 19650 container ids", () => {
  const p = parsePage(0, [run("REFER TO PRJ-AED-ZZ-01-DR-A-1001", 10, 10)], FRAME);
  assert.equal(p.refs[0]!.sheet, "PRJ-AED-ZZ-01-DR-A-1001");
});

test("perf: 20k runs parse quickly", () => {
  const runs: TextRun[] = [];
  for (let i = 0; i < 20000; i++) runs.push(run(i % 50 === 0 ? `SEE A-${100 + (i % 7)}` : `NOTE ${i} 1200 MM`, (i % 40) * 25, Math.floor(i / 40) * 1.3, 1));
  const t0 = performance.now();
  const p = parsePage(0, runs, FRAME);
  const ms = performance.now() - t0;
  assert.ok(p.refs.length >= 400, `refs ${p.refs.length}`);
  assert.ok(ms < 1500, `${ms.toFixed(0)} ms`);
  console.log(`    20k runs → ${p.lines} lines, ${p.refs.length} refs in ${ms.toFixed(0)} ms`);
});
