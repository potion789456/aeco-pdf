import type { Point } from "../geometry";
import { quadOf, type Line } from "../../links/sheetRefs";

/**
 * Text selection over pdf.js text lines (built by links/sheetRefs.buildLines,
 * which knows every character's start/end along its line). Used by the
 * highlight / strike-out / underline tools and by search.
 */
export interface Caret {
  line: number;
  /** Character boundary, 0..str.length. */
  index: number;
}

function frame(l: Line, p: Point) {
  const along = p.x * l.ux + p.y * l.uy;
  const across = p.x * -l.uy + p.y * l.ux;
  return { along, across };
}

/** The caret under `p` (PDF space), or null when there's no text there. `tol` in PDF units. */
export function caretAt(lines: readonly Line[], p: Point, tol: number): Caret | null {
  let best: Caret | null = null;
  let bestD = Infinity;
  lines.forEach((l, i) => {
    if (!l.starts.length) return;
    const { along, across } = frame(l, p);
    const lo = l.base - l.h * 0.3 - tol;
    const hi = l.base + l.h * 0.95 + tol;
    if (across < lo || across > hi) return;
    const a0 = l.starts[0]! - tol;
    const a1 = l.ends[l.ends.length - 1]! + tol;
    if (along < a0 || along > a1) return;
    const d = Math.abs(across - (l.base + l.h * 0.33));
    if (d >= bestD) return;
    bestD = d;
    let index = l.str.length;
    for (let k = 0; k < l.str.length; k++) {
      if (along < (l.starts[k]! + l.ends[k]!) / 2) {
        index = k;
        break;
      }
    }
    best = { line: i, index };
  });
  return best;
}

/** Lines in reading order for one text direction: top to bottom, then along the line. */
function readingOrder(lines: readonly Line[], angle: number): number[] {
  return lines
    .map((l, i) => ({ l, i }))
    .filter((x) => x.l.angle === angle)
    .sort((a, b) => b.l.base - a.l.base || a.l.starts[0]! - b.l.starts[0]!)
    .map((x) => x.i);
}

export interface TextRange {
  quads: Point[][];
  text: string;
}

const toQuad = (q: number[]): Point[] => [0, 1, 2, 3].map((k) => ({ x: q[k * 2]!, y: q[k * 2 + 1]! }));

/** Quads (one per line) and text between two carets, in reading order. Empty when a == b. */
export function rangeBetween(lines: readonly Line[], a: Caret, b: Caret): TextRange {
  const la = lines[a.line];
  const lb = lines[b.line];
  if (!la || !lb) return { quads: [], text: "" };
  const order = readingOrder(lines, la.angle);
  let ra = order.indexOf(a.line);
  let rb = order.indexOf(b.line);
  if (rb < 0) return { quads: [], text: "" };
  let start = a;
  let end = b;
  if (ra > rb || (ra === rb && a.index > b.index)) {
    [start, end] = [b, a];
    [ra, rb] = [rb, ra];
  }
  const quads: Point[][] = [];
  const parts: string[] = [];
  for (let r = ra; r <= rb; r++) {
    const li = order[r]!;
    const l = lines[li]!;
    const i = r === ra ? start.index : 0;
    const j = r === rb ? end.index : l.str.length;
    // Skip leading/trailing spaces so quads hug the words.
    let i2 = i;
    let j2 = j;
    while (i2 < j2 && l.str[i2] === " ") i2++;
    while (j2 > i2 && l.str[j2 - 1] === " ") j2--;
    if (j2 <= i2) continue;
    quads.push(toQuad(quadOf(l, i2, j2, 0)));
    parts.push(l.str.slice(i2, j2));
  }
  return { quads, text: parts.join(" ") };
}

export interface SearchHit {
  page: number;
  quads: Point[][];
}

/** Case-insensitive search within lines (matches don't span lines). */
export function searchLines(page: number, lines: readonly Line[], query: string): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: SearchHit[] = [];
  for (const l of readingOrderAll(lines)) {
    const s = l.str.toLowerCase();
    for (let at = s.indexOf(q); at >= 0; at = s.indexOf(q, at + q.length)) hits.push({ page, quads: [toQuad(quadOf(l, at, at + q.length, 0.05))] });
  }
  return hits;
}

function readingOrderAll(lines: readonly Line[]): Line[] {
  return [...lines].sort((a, b) => a.angle - b.angle || b.base - a.base || a.starts[0]! - b.starts[0]!);
}
