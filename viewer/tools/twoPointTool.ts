import { distance, type Point } from "../geometry";
import { constrain45 } from "./constrain";
import type { Draft, Tool, ToolContext, ToolId } from "./types";

const DRAG_PX = 5;

/**
 * Shared interaction for two-point tools: supports both click–click
 * (Bluebeam style, precise) and press–drag–release (fast).
 */
function createTwoPointTool(
  id: ToolId,
  commit: (a: Point, b: Point, ctx: ToolContext) => void,
  draft: (a: Point, b: Point, ctx: ToolContext) => Draft,
): Tool {
  let a: Point | null = null;
  let aScreen: Point | null = null;
  let b: Point | null = null;
  let firstPress = false;

  const reset = () => {
    a = aScreen = b = null;
    firstPress = false;
  };
  const finish = (ctx: ToolContext) => {
    if (a && b && distance(a, b) > 0) commit(a, b, ctx);
    reset();
    ctx.invalidate();
  };
  const track = (p: { pdf: Point; shift: boolean }) => {
    if (a) b = p.shift ? constrain45(a, p.pdf) : p.pdf;
  };

  return {
    id,
    cursor: "crosshair",
    down(p, ctx) {
      if (!a) {
        a = b = p.pdf;
        aScreen = p.screen;
        firstPress = true;
      } else {
        track(p);
        finish(ctx);
      }
    },
    move(p, ctx) {
      if (!a) return;
      track(p);
      ctx.invalidate();
    },
    up(p, ctx) {
      if (firstPress && aScreen && distance(aScreen, p.screen) > DRAG_PX) {
        track(p);
        finish(ctx);
      }
      firstPress = false;
    },
    hasPending: () => a !== null,
    cancel: reset,
    draft: (ctx) => (a && b ? draft(a, b, ctx) : null),
  };
}

export const createLengthTool = () =>
  createTwoPointTool(
    "length",
    (a, b, ctx) =>
      ctx.store.addMarkup({ ...ctx.stamp(), type: "length", a, b }),
    (a, b, ctx) => ({ kind: "markup", markup: { ...ctx.stamp(true), type: "length", a, b } }),
  );

export const createLineTool = () =>
  createTwoPointTool(
    "line",
    (a, b, ctx) => ctx.store.addMarkup({ ...ctx.stamp(), type: "line", a, b }),
    (a, b, ctx) => ({ kind: "markup", markup: { ...ctx.stamp(true), type: "line", a, b } }),
  );

export const createCalibrateTool = () =>
  createTwoPointTool(
    "calibrate",
    (a, b, ctx) => ctx.requestCalibration(a, b),
    (a, b) => ({ kind: "calibration", a, b }),
  );
