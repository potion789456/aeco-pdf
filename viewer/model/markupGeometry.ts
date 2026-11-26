import { boundsOf, distance, distanceToSegment, pointInPolygon, type Box, type Point } from "../geometry";
import { NOTE_SIZE, type Markup } from "./types";

const corners = (x: number, y: number, w: number, h: number): Point[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

/** Outline vertices in PDF space (box kinds → 4 corners; ink/highlight → every point). Used for bounds and screen extents. */
export function outline(m: Markup): Point[] {
  switch (m.type) {
    case "rect":
    case "cloud":
    case "ellipse":
    case "text":
      return corners(m.x, m.y, m.w, m.h);
    case "note":
      return corners(m.x, m.y, NOTE_SIZE, NOTE_SIZE);
    case "length":
    case "line":
      return [m.a, m.b];
    case "polyline":
      return m.points;
    case "ink":
      return m.paths.flat();
    case "highlight":
      return m.quads.flat();
    case "hyperlink":
      return m.quad;
  }
}

export const markupBounds = (m: Markup): Box => boundsOf(outline(m));

/** Box-shaped kinds that can be resized from their bounds. */
export const isBoxKind = (m: Markup): m is Extract<Markup, { type: "rect" | "cloud" | "ellipse" | "text" }> =>
  m.type === "rect" || m.type === "cloud" || m.type === "ellipse" || m.type === "text";

/**
 * Hit test in PDF space. `tol` is in PDF points (callers pass N screen px / zoom).
 * Filled shapes hit anywhere inside; unfilled ones only near their outline
 * (so you can click *through* an empty cloud to what's under it). Text boxes,
 * notes, highlights and links are always solid.
 */
export function hitTest(m: Markup, p: Point, tol: number): boolean {
  const t = tol + m.style.width / 2;
  switch (m.type) {
    case "hyperlink":
      return pointInPolygon(p, m.quad);
    case "highlight":
      return m.quads.some((q) => pointInPolygon(p, q));
    case "text":
    case "note": {
      const b = markupBounds(m);
      return p.x >= b.minX - tol && p.x <= b.maxX + tol && p.y >= b.minY - tol && p.y <= b.maxY + tol;
    }
    case "ellipse": {
      const rx = m.w / 2;
      const ry = m.h / 2;
      if (rx <= 0 || ry <= 0) return false;
      const nx = (p.x - (m.x + rx)) / rx;
      const ny = (p.y - (m.y + ry)) / ry;
      const r = Math.hypot(nx, ny);
      if (m.style.fill && r <= 1) return true;
      return Math.abs(r - 1) * Math.min(rx, ry) <= t;
    }
    case "ink":
      return m.paths.some((path) => {
        if (path.length === 1) return distance(p, path[0]!) <= t;
        for (let i = 1; i < path.length; i++) if (distanceToSegment(p, path[i - 1]!, path[i]!) <= t) return true;
        return false;
      });
    case "cloud": {
      // Scallops bulge outward — accept a band around the outline.
      const b = markupBounds(m);
      if (m.style.fill && pointInPolygon(p, outline(m))) return true;
      const inOuter = p.x >= b.minX - t * 3 && p.x <= b.maxX + t * 3 && p.y >= b.minY - t * 3 && p.y <= b.maxY + t * 3;
      const inInner = p.x > b.minX + t && p.x < b.maxX - t && p.y > b.minY + t && p.y < b.maxY - t;
      return inOuter && !inInner;
    }
    case "rect":
    case "length":
    case "line":
    case "polyline": {
      const pts = outline(m);
      const closed = m.type === "rect" || (m.type === "polyline" && m.closed);
      if (closed && m.style.fill && pointInPolygon(p, pts)) return true;
      const n = closed ? pts.length : pts.length - 1;
      for (let i = 0; i < n; i++) if (distanceToSegment(p, pts[i]!, pts[(i + 1) % pts.length]!) <= t) return true;
      return pts.length === 1 && distance(p, pts[0]!) <= t;
    }
  }
}

/** Topmost markup under `p` (last drawn wins). */
export function pick(markups: readonly Markup[], p: Point, tol: number): Markup | null {
  for (let i = markups.length - 1; i >= 0; i--) if (hitTest(markups[i]!, p, tol)) return markups[i]!;
  return null;
}

/** Ramanujan's approximation of an ellipse perimeter. */
export function ellipsePerimeter(w: number, h: number): number {
  const a = w / 2;
  const b = h / 2;
  return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
}
