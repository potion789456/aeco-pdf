import { distance, distanceToSegment, type Point } from "../geometry";
import { newId } from "../model/store";
import type { HighlightMarkup, InkMarkup, MarkupStyle, TextMarkupVariant } from "../model/types";
import { caretAt, rangeBetween, type Caret } from "../text/textSelect";
import type { Draft, PointerInfo, Tool, ToolContext } from "./types";

/** Screen-space px per PDF unit at the current zoom (rotation-safe). */
const pxPerPt = (ctx: ToolContext, at: Point) => distance(ctx.toScreen(at), ctx.toScreen({ x: at.x + 1, y: at.y }));

/** Unit vectors in PDF space for the screen's right (u) and down (v) directions at `s`. */
function viewAxes(ctx: ToolContext, s: Point) {
  const o = ctx.toPdf(s);
  const r = ctx.toPdf({ x: s.x + 1, y: s.y });
  const d = ctx.toPdf({ x: s.x, y: s.y + 1 });
  const n = (p: Point) => {
    const l = Math.hypot(p.x - o.x, p.y - o.y) || 1;
    return { x: (p.x - o.x) / l, y: (p.y - o.y) / l };
  };
  return { u: n(r), v: n(d) };
}

/** Ramer–Douglas–Peucker simplification (keeps freehand strokes light without visible change). */
export function simplify(pts: Point[], eps: number): Point[] {
  if (pts.length < 3) return pts;
  let maxD = 0;
  let idx = 0;
  const a = pts[0]!;
  const b = pts[pts.length - 1]!;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distanceToSegment(pts[i]!, a, b);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD <= eps) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)];
}

// ── pen ────────────────────────────────────────────────────────────────────
/**
 * Freehand pen. Strokes drawn within 1.5 s of each other join the same ink
 * markup (handwriting stays one object, like Acrobat); pause longer and the
 * next stroke starts a new one.
 */
export function createInkTool(opts: { highlighter?: boolean } = {}): Tool {
  let stroke: Point[] | null = null;
  let last: { id: string; at: number } | null = null;
  const JOIN_MS = 1500;
  return {
    id: "ink",
    cursor: "crosshair",
    down(p) {
      stroke = [p.pdf];
    },
    move(p, ctx) {
      if (!stroke) return;
      const prev = stroke[stroke.length - 1]!;
      if (distance(ctx.toScreen(prev), p.screen) >= 1) stroke.push(p.pdf);
      ctx.invalidate();
    },
    up(p, ctx) {
      if (!stroke) return;
      stroke.push(p.pdf);
      const path = simplify(stroke, 0.6 / pxPerPt(ctx, p.pdf));
      stroke = null;
      const prev = last && Date.now() - last.at < JOIN_MS ? ctx.store.markup(last.id) : undefined;
      if (prev && prev.type === "ink" && prev.page === ctx.page) {
        ctx.store.updateGeometry(prev.id, { paths: [...prev.paths, path] });
        last = { id: prev.id, at: Date.now() };
      } else {
        const m: InkMarkup = { ...ctx.stamp(), type: "ink", paths: [path], ...(opts.highlighter ? { highlighter: true } : {}) };
        ctx.store.addMarkup(m);
        last = { id: m.id, at: Date.now() };
      }
      ctx.invalidate();
    },
    hasPending: () => stroke !== null,
    cancel: () => {
      stroke = null;
    },
    draft(ctx) {
      if (!stroke) return null;
      return { kind: "markup", markup: { ...ctx.stamp(true), type: "ink", paths: [stroke] } };
    },
  };
}

// ── highlight / strike-out / underline ───────────────────────────────────────
const HIGHLIGHTER_PT = 11;

/**
 * Drag across text like a text selection; the selected characters get a
 * highlight (or strike-out / underline) — exactly the Acrobat behaviour.
 * On scanned sheets without a text layer, highlight falls back to a
 * highlighter pen so it still works.
 */
export function createHighlightTool(variant: TextMarkupVariant): Tool {
  let anchor: Caret | null = null;
  let focus: Caret | null = null;
  let free: Point[] | null = null;
  /** Pressed before the page's text had loaded: retry the caret as soon as it arrives. */
  let waiting: Point | null = null;
  const reset = () => {
    anchor = focus = null;
    free = null;
    waiting = null;
  };
  const build = (ctx: ToolContext, draft: boolean): HighlightMarkup | null => {
    const lines = ctx.textLines();
    if (!anchor || !focus || !lines) return null;
    const r = rangeBetween(lines, anchor, focus);
    if (!r.quads.length) return null;
    return { ...ctx.stamp(draft), type: "highlight", variant, quads: r.quads, content: r.text };
  };
  const highlighterStyle = (s: MarkupStyle): MarkupStyle => ({ ...s, width: HIGHLIGHTER_PT, opacity: Math.min(s.opacity, 0.6) });
  return {
    id: variant === "highlight" ? "highlight" : variant,
    cursor: "text",
    down(p, ctx) {
      const lines = ctx.textLines();
      const tol = 3 / pxPerPt(ctx, p.pdf);
      const c = lines ? caretAt(lines, p.pdf, tol) : null;
      if (c) {
        anchor = focus = c;
      } else if (!lines) {
        waiting = p.pdf;
        if (variant === "highlight") free = [p.pdf];
      } else if (variant === "highlight") {
        free = [p.pdf];
      }
    },
    move(p, ctx) {
      if (waiting) {
        const lines = ctx.textLines();
        if (lines) {
          const c = caretAt(lines, waiting, 3 / pxPerPt(ctx, waiting));
          waiting = null;
          if (c) {
            anchor = focus = c;
            free = null;
          }
        }
      }
      if (free) {
        free.push(p.pdf);
        return ctx.invalidate();
      }
      if (!anchor) return;
      const lines = ctx.textLines();
      const c = lines && caretAt(lines, p.pdf, 6 / pxPerPt(ctx, p.pdf));
      if (c && c.line !== -1) focus = c;
      ctx.invalidate();
    },
    up(p, ctx) {
      if (free) {
        free.push(p.pdf);
        const base = ctx.stamp();
        if (free.length > 1)
          ctx.store.addMarkup({ ...base, style: highlighterStyle(base.style), type: "ink", highlighter: true, paths: [simplify(free, 0.8 / pxPerPt(ctx, p.pdf))] });
      } else {
        const m = build(ctx, false);
        if (m) ctx.store.addMarkup(m);
      }
      reset();
      ctx.invalidate();
    },
    hasPending: () => anchor !== null || free !== null || waiting !== null,
    cancel: reset,
    draft(ctx): Draft | null {
      if (free) {
        const base = ctx.stamp(true);
        return { kind: "markup", markup: { ...base, style: highlighterStyle(base.style), type: "ink", highlighter: true, paths: [free] } };
      }
      const m = build(ctx, true);
      return m ? { kind: "markup", markup: m } : null;
    },
  };
}

// ── text box ────────────────────────────────────────────────────────────────
const TEXT_W = 200;
const TEXT_H = 40;

/** Click to drop a text box (or drag to size it), then type. */
export function createTextTool(): Tool {
  let start: { pdf: Point; screen: Point } | null = null;
  let end: Point | null = null;
  const rect = (ctx: ToolContext, p: PointerInfo) => {
    if (start && distance(start.screen, p.screen) > 6) return { a: start.pdf, b: p.pdf };
    const s = start?.screen ?? p.screen;
    const a = start?.pdf ?? p.pdf;
    const { u, v } = viewAxes(ctx, s);
    return { a, b: { x: a.x + u.x * TEXT_W + v.x * TEXT_H, y: a.y + u.y * TEXT_W + v.y * TEXT_H } };
  };
  return {
    id: "text",
    cursor: "text",
    down(p) {
      start = { pdf: p.pdf, screen: p.screen };
      end = p.pdf;
    },
    move(p, ctx) {
      if (!start) return;
      end = p.pdf;
      ctx.invalidate();
    },
    up(p, ctx) {
      if (!start) return;
      const { a, b } = rect(ctx, p);
      const id = newId();
      ctx.store.addMarkup({
        ...ctx.stamp(),
        id,
        type: "text",
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        w: Math.max(24, Math.abs(b.x - a.x)),
        h: Math.max(14, Math.abs(b.y - a.y)),
        content: "",
      });
      start = end = null;
      ctx.editText(id);
    },
    hasPending: () => start !== null,
    cancel: () => {
      start = end = null;
    },
    draft(ctx) {
      if (!start || !end || distance(ctx.toScreen(start.pdf), ctx.toScreen(end)) < 6) return null;
      return {
        kind: "markup",
        markup: {
          ...ctx.stamp(true),
          type: "rect",
          x: Math.min(start.pdf.x, end.x),
          y: Math.min(start.pdf.y, end.y),
          w: Math.abs(end.x - start.pdf.x),
          h: Math.abs(end.y - start.pdf.y),
          style: { stroke: "#2563eb", fill: null, width: 0.5, opacity: 0.8, dash: "dashed" },
        },
      };
    },
  };
}

// ── sticky note ─────────────────────────────────────────────────────────────
export function createNoteTool(): Tool {
  return {
    id: "note",
    cursor: "copy",
    down(p, ctx) {
      const id = newId();
      ctx.store.addMarkup({ ...ctx.stamp(), id, type: "note", x: p.pdf.x - 10, y: p.pdf.y - 10, content: "" });
      ctx.editText(id);
    },
    hasPending: () => false,
    cancel() {},
    draft: () => null,
  };
}

// ── signature ───────────────────────────────────────────────────────────────
const SIGNATURE_H = 36;

/** Click to place your saved signature (drawn once in the signature pad). */
export function createSignatureTool(): Tool {
  return {
    id: "signature",
    cursor: "copy",
    down(p, ctx) {
      const sig = ctx.signature();
      if (!sig) return ctx.requestSignature();
      const { u, v } = viewAxes(ctx, p.screen);
      let w = 0;
      for (const path of sig) for (const q of path) w = Math.max(w, q.x);
      // Normalised strokes: x right, y down, height 1. Centre on the click.
      const ox = (-w / 2) * SIGNATURE_H;
      const oy = -0.5 * SIGNATURE_H;
      const map = (q: Point): Point => {
        const sx = ox + q.x * SIGNATURE_H;
        const sy = oy + q.y * SIGNATURE_H;
        return { x: p.pdf.x + u.x * sx + v.x * sy, y: p.pdf.y + u.y * sx + v.y * sy };
      };
      const id = newId();
      const base = ctx.stamp();
      ctx.store.addMarkup({
        ...base,
        id,
        type: "ink",
        subject: "Signature",
        style: { stroke: "#0f172a", fill: null, width: 1.3, opacity: 1, dash: "solid" },
        paths: sig.map((path) => path.map(map)),
      });
      ctx.selectAfterCreate(id);
    },
    hasPending: () => false,
    cancel() {},
    draft: () => null,
  };
}
