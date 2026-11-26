import { distance, type Point } from "../geometry";
import type { PolylineMarkup } from "../model/types";
import { constrain45 } from "./constrain";
import type { PointerInfo, Tool, ToolContext } from "./types";

const CLOSE_PX = 8;

/**
 * Click to add vertices. Finish with double-click or Enter; click the first
 * vertex to close the shape (containment zones, rooms). Backspace removes the
 * last vertex, Esc cancels. Shift snaps each segment to 45°.
 */
export function createPolylineTool(): Tool {
  let pts: Point[] = [];
  let hover: Point | null = null;

  const reset = () => {
    pts = [];
    hover = null;
  };
  const snap = (p: PointerInfo) => (p.shift && pts.length ? constrain45(pts[pts.length - 1]!, p.pdf) : p.pdf);

  const finish = (ctx: ToolContext, closed: boolean) => {
    // Drop a trailing duplicate (the 2nd press of a double-click lands on the last vertex).
    const clean = pts.filter((p, i) => i === 0 || distance(p, pts[i - 1]!) > 1e-6);
    if (clean.length >= (closed ? 3 : 2)) ctx.store.addMarkup({ ...ctx.stamp(), type: "polyline", points: clean, closed });
    reset();
    ctx.invalidate();
  };

  const nearFirst = (p: PointerInfo, ctx: ToolContext) =>
    pts.length >= 3 && distance(ctx.toScreen(pts[0]!), p.screen) <= CLOSE_PX;

  return {
    id: "polyline",
    cursor: "crosshair",
    down(p, ctx) {
      if (nearFirst(p, ctx)) return finish(ctx, true);
      if (p.clicks >= 2 && pts.length >= 2) return finish(ctx, false);
      pts.push(snap(p));
      ctx.invalidate();
    },
    move(p, ctx) {
      if (!pts.length) return;
      hover = nearFirst(p, ctx) ? pts[0]! : snap(p);
      ctx.invalidate();
    },
    key(e, ctx) {
      if (!pts.length) return false;
      if (e.key === "Enter") {
        finish(ctx, false);
        return true;
      }
      if (e.key === "Backspace") {
        pts.pop();
        if (!pts.length) hover = null;
        ctx.invalidate();
        return true;
      }
      return false;
    },
    hasPending: () => pts.length > 0,
    cancel: reset,
    draft(ctx) {
      if (!pts.length) return null;
      const points = hover ? [...pts, hover] : pts;
      const m: PolylineMarkup = { ...ctx.stamp(true), type: "polyline", points, closed: false };
      return { kind: "markup", markup: m };
    },
  };
}
