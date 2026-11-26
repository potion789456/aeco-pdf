import type { Box, Point } from "../geometry";
import { markupBounds } from "./markupGeometry";
import type { Markup } from "./types";

/**
 * Pure geometry for the transform engine. Everything is in PDF user space and
 * returns a *geometry patch* (the `geom` part of a markup), which the
 * DocStore writes to Yjs as one atomic value per markup.
 */
export type GeomPatch = Record<string, unknown>;

/** Which box edges a handle drags: -1 = min edge, 1 = max edge, 0 = neither (midpoint axis). */
export interface BoxHandle {
  kind: "box";
  sx: -1 | 0 | 1;
  sy: -1 | 0 | 1;
  at: Point; // PDF
}
export interface VertexHandle {
  kind: "vertex";
  index: number;
  at: Point; // PDF
}
export type Handle = BoxHandle | VertexHandle;

const EPS = 1e-6;

/** Handles for a single selected markup. Vertex handles come first (they win hit-tests). */
export function handlesFor(m: Markup): Handle[] {
  const out: Handle[] = [];
  // Notes are fixed-size icons and highlights follow the text: move only.
  if (m.type === "note" || m.type === "highlight") return out;
  if (m.type === "length" || m.type === "line") {
    out.push({ kind: "vertex", index: 0, at: m.a }, { kind: "vertex", index: 1, at: m.b });
    return out; // a dimension line is edited by its endpoints only
  }
  if (m.type === "polyline") m.points.forEach((at, index) => out.push({ kind: "vertex", index, at }));
  const b = markupBounds(m);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  for (const sx of [-1, 0, 1] as const)
    for (const sy of [-1, 0, 1] as const) {
      if (!sx && !sy) continue;
      if ((sx && w < EPS) || (sy && h < EPS)) continue; // can't scale a flat axis
      out.push({ kind: "box", sx, sy, at: { x: pick(sx, b.minX, b.maxX), y: pick(sy, b.minY, b.maxY) } });
    }
  return out;
}

const pick = (s: -1 | 0 | 1, min: number, max: number) => (s < 0 ? min : s > 0 ? max : (min + max) / 2);

// ── translate ───────────────────────────────────────────────────────────────
export function translate(m: Markup, dx: number, dy: number): GeomPatch {
  const t = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
  switch (m.type) {
    case "rect":
    case "cloud":
    case "ellipse":
    case "text":
    case "note":
      return { x: m.x + dx, y: m.y + dy };
    case "length":
    case "line":
      return { a: t(m.a), b: t(m.b) };
    case "polyline":
      return { points: m.points.map(t) };
    case "ink":
      return { paths: m.paths.map((p) => p.map(t)) };
    case "highlight":
      return { quads: m.quads.map((q) => q.map(t)) };
    case "hyperlink":
      return { quad: m.quad.map(t) };
  }
}

// ── resize (scale about the opposite edge/corner) ───────────────────────────
/**
 * Scale `m` (as it was when the drag started) so the dragged handle follows `p`.
 * The opposite edge stays fixed; dragging past it mirrors the shape (like
 * Figma/Bluebeam). `keepAspect` (Shift) scales uniformly from corners.
 */
export function resize(m: Markup, start: Box, h: BoxHandle, p: Point, keepAspect: boolean): GeomPatch {
  const fx = h.sx < 0 ? start.maxX : start.minX; // fixed edge x
  const fy = h.sy < 0 ? start.maxY : start.minY;
  const mx = h.sx < 0 ? start.minX : start.maxX; // moving edge x (at drag start)
  const my = h.sy < 0 ? start.minY : start.maxY;
  let kx = h.sx ? safeDiv(p.x - fx, mx - fx) : 1;
  let ky = h.sy ? safeDiv(p.y - fy, my - fy) : 1;
  if (keepAspect && h.sx && h.sy) {
    const k = Math.max(Math.abs(kx), Math.abs(ky));
    kx = Math.sign(kx || 1) * k;
    ky = Math.sign(ky || 1) * k;
  }
  const map = (q: Point): Point => ({ x: fx + (q.x - fx) * kx, y: fy + (q.y - fy) * ky });

  switch (m.type) {
    case "note":
      return { x: m.x, y: m.y };
    case "rect":
    case "cloud":
    case "ellipse":
    case "text": {
      const a = map({ x: m.x, y: m.y });
      const b = map({ x: m.x + m.w, y: m.y + m.h });
      return {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        w: Math.max(Math.abs(b.x - a.x), 0.5),
        h: Math.max(Math.abs(b.y - a.y), 0.5),
      };
    }
    case "length":
    case "line":
      return { a: map(m.a), b: map(m.b) };
    case "polyline":
      return { points: m.points.map(map) };
    case "ink":
      return { paths: m.paths.map((p) => p.map(map)) };
    case "highlight":
      return { quads: m.quads.map((q) => q.map(map)) };
    case "hyperlink":
      return { quad: m.quad.map(map) };
  }
}

const safeDiv = (a: number, b: number) => (Math.abs(b) < EPS ? 1 : a / b);

// ── reshape (drag one vertex) ───────────────────────────────────────────────
export function moveVertex(m: Markup, index: number, p: Point): GeomPatch | null {
  if (m.type === "length" || m.type === "line") return index === 0 ? { a: p } : { b: p };
  if (m.type === "polyline") return { points: m.points.map((q, i) => (i === index ? p : q)) };
  return null;
}

/** Apply a geometry patch locally (for previews / chained transforms). */
export const withGeom = <M extends Markup>(m: M, g: GeomPatch): M => ({ ...m, ...g }) as M;

/** The full geometry of a markup as a patch (used to restore on Esc). */
export function geomOf(m: Markup): GeomPatch {
  switch (m.type) {
    case "rect":
    case "cloud":
    case "ellipse":
    case "text":
      return { x: m.x, y: m.y, w: m.w, h: m.h };
    case "note":
      return { x: m.x, y: m.y };
    case "length":
    case "line":
      return { a: m.a, b: m.b };
    case "polyline":
      return { points: m.points, closed: m.closed };
    case "ink":
      return { paths: m.paths };
    case "highlight":
      return { quads: m.quads };
    case "hyperlink":
      return { quad: m.quad };
  }
}
