import { distance, type Point } from "../geometry";
import type { CloudMarkup, EllipseMarkup, RectMarkup } from "../model/types";
import type { Tool, ToolContext } from "./types";

const MIN_DRAG_PX = 3;

/** Drag-to-draw box tools: plain rectangle and revision cloud share everything but the kind. */
export function createBoxTool(kind: "rect" | "cloud" | "ellipse"): Tool {
  let start: Point | null = null;
  let startScreen: Point | null = null;
  let end: Point | null = null;

  const build = (ctx: ToolContext, draft: boolean): RectMarkup | CloudMarkup | EllipseMarkup | null => {
    if (!start || !end) return null;
    return {
      ...ctx.stamp(draft),
      type: kind,
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      w: Math.abs(end.x - start.x),
      h: Math.abs(end.y - start.y),
    };
  };

  const reset = () => (start = startScreen = end = null);

  return {
    id: kind,
    cursor: "crosshair",
    down(p) {
      start = end = p.pdf;
      startScreen = p.screen;
    },
    move(p, ctx) {
      if (!start) return;
      end = p.pdf;
      if (p.shift) {
        const s = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y));
        end = { x: start.x + Math.sign(end.x - start.x || 1) * s, y: start.y + Math.sign(end.y - start.y || 1) * s };
      }
      ctx.invalidate();
    },
    up(p, ctx) {
      if (start && startScreen && distance(startScreen, p.screen) >= MIN_DRAG_PX) {
        const m = build(ctx, false);
        if (m) ctx.store.addMarkup(m);
      }
      reset();
      ctx.invalidate();
    },
    hasPending: () => start !== null,
    cancel: reset,
    draft(ctx) {
      const m = build(ctx, true);
      return m ? { kind: "markup", markup: m } : null;
    },
  };
}

export const createRectangleTool = () => createBoxTool("rect");
export const createCloudTool = () => createBoxTool("cloud");
export const createEllipseTool = () => createBoxTool("ellipse");
