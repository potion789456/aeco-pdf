import type { Box } from "../geometry";

/**
 * Uniform-grid spatial hash over PDF space (one per page).
 *
 * Why a grid and not an R-tree: markups are edited *continuously* (a drag
 * rewrites a shape's bounds 60×/s, locally and from peers), and a grid makes
 * update = remove + insert in O(cells covered) with no rebalancing. Queries
 * touch only the cells under the cursor / viewport, so hit-testing and
 * culling stay O(k) in the number of nearby shapes, not O(n) on the sheet —
 * 10k polygons on a data-centre masterplan cost the same per click as 10.
 *
 * 64 pt cells ≈ 22 mm on the plotted sheet. An A0 sheet is ~53×37 cells.
 * Very large shapes are kept in a separate "huge" list rather than smeared
 * across thousands of cells.
 */
const CELL = 64;
const HUGE_CELLS = 4096;

export class GridIndex {
  private cells = new Map<number, Set<string>>();
  private boxes = new Map<string, Box>();
  private huge = new Set<string>();

  get size() {
    return this.boxes.size;
  }

  insert(id: string, b: Box) {
    this.remove(id);
    this.boxes.set(id, b);
    const [x0, y0, x1, y1] = cellRange(b);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > HUGE_CELLS) return void this.huge.add(id);
    for (let cx = x0; cx <= x1; cx++)
      for (let cy = y0; cy <= y1; cy++) {
        const k = key(cx, cy);
        let s = this.cells.get(k);
        if (!s) this.cells.set(k, (s = new Set()));
        s.add(id);
      }
  }

  remove(id: string) {
    const b = this.boxes.get(id);
    if (!b) return;
    this.boxes.delete(id);
    if (this.huge.delete(id)) return;
    const [x0, y0, x1, y1] = cellRange(b);
    for (let cx = x0; cx <= x1; cx++)
      for (let cy = y0; cy <= y1; cy++) {
        const k = key(cx, cy);
        const s = this.cells.get(k);
        if (s && s.delete(id) && !s.size) this.cells.delete(k);
      }
  }

  /** Ids whose bounding box intersects `q` (exact box test, no false positives). */
  query(q: Box): Set<string> {
    const out = new Set<string>();
    const [x0, y0, x1, y1] = cellRange(q);
    const test = (id: string) => {
      const b = this.boxes.get(id)!;
      if (b.minX <= q.maxX && b.maxX >= q.minX && b.minY <= q.maxY && b.maxY >= q.minY) out.add(id);
    };
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > this.cells.size) {
      // Query larger than the populated grid (zoomed out) — scan populated cells instead.
      for (const s of this.cells.values()) s.forEach((id) => out.has(id) || test(id));
    } else {
      for (let cx = x0; cx <= x1; cx++)
        for (let cy = y0; cy <= y1; cy++) this.cells.get(key(cx, cy))?.forEach((id) => out.has(id) || test(id));
    }
    this.huge.forEach(test);
    return out;
  }
}

const cellRange = (b: Box) =>
  [Math.floor(b.minX / CELL), Math.floor(b.minY / CELL), Math.floor(b.maxX / CELL), Math.floor(b.maxY / CELL)] as const;
// Cantor-free packing: PDF coords stay well inside ±2^20 cells.
const key = (cx: number, cy: number) => (cx + 1048576) * 2097152 + (cy + 1048576);
