import type { Point } from "../viewer/geometry";

/**
 * The user's signature, kept on this device only (localStorage), as strokes
 * normalised to a box 1 unit high (x right, y down).
 */
const KEY = "aeco.signature";

export function getSignature(): Point[][] | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Point[][] | null;
    return Array.isArray(v) && v.length ? v : null;
  } catch {
    return null;
  }
}

export function setSignature(strokes: Point[][] | null) {
  try {
    if (strokes) localStorage.setItem(KEY, JSON.stringify(strokes));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Normalise raw strokes (screen px, y down) to height 1, origin at the top-left of their bounds. */
export function normaliseStrokes(strokes: Point[][]): Point[][] {
  const pts = strokes.flat();
  const minX = Math.min(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const maxY = Math.max(...pts.map((p) => p.y));
  const h = Math.max(1, maxY - minY);
  return strokes.map((s) => s.map((p) => ({ x: +((p.x - minX) / h).toFixed(4), y: +((p.y - minY) / h).toFixed(4) })));
}
