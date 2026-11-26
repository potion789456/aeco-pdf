import { apply, distance, midpoint, polygonArea, polylineLength, type Matrix, type Point } from "../geometry";
import { measureArea, measureLength } from "../model/measure";
import { outline } from "../model/markupGeometry";
import { STATUS_META, type Calibration, type HyperlinkMarkup, type Markup, type MarkupStyle } from "../model/types";
import { CSS_FONT_FAMILY, DEFAULT_FONT_SIZE, LINE_HEIGHT, TEXT_PAD, wrapText } from "../model/textLayout";
import { handlesFor } from "../model/transform";
import type { Draft } from "../tools/types";

const SELECT = "#2563eb";
const CALIBRATE = "#d946ef";
/** Revision-cloud scallop chord on the plotted sheet (pt). */
const CLOUD_CHORD_PT = 18;
/** Level of detail: measurement labels only on shapes at least this big on screen (px). */
const LABEL_MIN_PX = 56;

export interface DrawParams {
  toScreen: Matrix; // PDF → CSS px
  zoom: number;
  dpr: number;
  markups: readonly Markup[];
  calibration: Calibration | undefined;
  draft: Draft | null;
  /** Local selection. Handles are drawn when exactly one markup is selected. */
  selection: readonly string[];
  /** Other users' selections, drawn in their colour with a name tag. */
  remote: readonly RemoteSelection[];
  /** Hyperlink under the pointer (drawn highlighted with its target). */
  hoverLink?: string | null;
  /** Outline every hyperlink ("Show Hyperlinks"). */
  showLinks?: boolean;
  /** Sheet number for a page (hover tooltip "→ A-101"). */
  sheetName?: (page: number) => string | undefined;
  /** Text box / note being edited in the DOM overlay — skip drawing its text. */
  editingId?: string | null;
  /** Search results on this page; `active` is the current one. */
  searchHits?: readonly Point[][];
  activeHit?: number;
}

export interface RemoteSelection {
  name: string;
  color: string;
  ids: readonly string[];
  /** Id they're dragging right now (soft lock) — drawn solid with "editing". */
  grabbing: string | null;
}

/**
 * Immediate-mode markup renderer (Canvas2D).
 *
 * Geometry is projected PDF→screen on the CPU and stroked in screen space, so
 * labels/handles stay crisp and constant-size while line weights (stored in pt)
 * scale with zoom like real ink. For 10k+ markups per sheet this moves to a
 * WebGL layer with an R-tree for culling (see README roadmap).
 */
export function drawMarkups(ctx: CanvasRenderingContext2D, p: DrawParams) {
  ctx.setTransform(p.dpr, 0, 0, p.dpr, 0, 0);
  const P = (pt: Point) => apply(p.toScreen, pt);

  const byId = new Map<string, Markup>();
  const selected = new Set(p.selection);
  let hovered: HyperlinkMarkup | null = null;
  for (const m of p.markups) {
    byId.set(m.id, m);
    if (m.type === "hyperlink") {
      const hot = m.id === p.hoverLink;
      if (hot) hovered = m;
      if (hot || p.showLinks || selected.has(m.id)) drawLink(ctx, m, P, hot);
      continue;
    }
    drawMarkup(ctx, m, P, p.zoom, p.calibration, false, m.id === p.editingId);
  }
  if (hovered) linkTooltip(ctx, hovered, P, p.sheetName);
  if (p.searchHits?.length) drawSearchHits(ctx, p.searchHits, p.activeHit ?? -1, P);
  // Other users' selections first, so mine (and my handles) sit on top.
  for (const r of p.remote)
    for (const id of r.ids) {
      const m = byId.get(id);
      if (m) drawRemoteSelection(ctx, m, P, r, r.grabbing === id);
    }
  const mine = p.selection.map((id) => byId.get(id)).filter((m): m is Markup => !!m);
  for (const m of mine) drawSelectionBox(ctx, m, P);
  if (mine.length === 1 && p.selection.length === 1) drawHandles(ctx, mine[0]!, P);

  const d = p.draft;
  if (d?.kind === "markup") drawMarkup(ctx, d.markup, P, p.zoom, p.calibration, true);
  if (d?.kind === "calibration") {
    const a = P(d.a);
    const b = P(d.b);
    ctx.save();
    ctx.strokeStyle = CALIBRATE;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    line(ctx, [a, b]);
    ctx.setLineDash([]);
    endTick(ctx, a, b, CALIBRATE);
    endTick(ctx, b, a, CALIBRATE);
    ctx.restore();
    label(ctx, midpoint(a, b), `${distance(d.a, d.b).toFixed(1)} pt`, CALIBRATE);
  }
}

function applyStroke(ctx: CanvasRenderingContext2D, s: MarkupStyle, zoom: number) {
  const w = Math.max(1, s.width * zoom);
  ctx.strokeStyle = s.stroke;
  ctx.lineWidth = w;
  ctx.lineJoin = "round";
  ctx.lineCap = s.dash === "dotted" ? "round" : "butt";
  // Dash lengths are multiples of the line width, so patterns keep their proportions at any zoom.
  ctx.setLineDash(s.dash === "dashed" ? [w * 4, w * 2.5] : s.dash === "dotted" ? [0.01, w * 2.2] : []);
  return w;
}

function fillShape(ctx: CanvasRenderingContext2D, s: MarkupStyle) {
  if (!s.fill) return;
  ctx.save();
  ctx.globalAlpha *= s.fillOpacity ?? 1;
  ctx.fillStyle = s.fill;
  ctx.fill();
  ctx.restore();
}

function drawMarkup(
  ctx: CanvasRenderingContext2D,
  m: Markup,
  P: (p: Point) => Point,
  zoom: number,
  cal: Calibration | undefined,
  isDraft: boolean,
  editing = false,
) {
  const s = m.style;
  const status = m.status ?? "none";
  ctx.save();
  // Rejected / void items stay visible for the record, but recede (and are left out of exports).
  ctx.globalAlpha = s.opacity * (isDraft ? 0.85 : 1) * (STATUS_META[status].excludeOnExport ? 0.35 : 1);
  const w = applyStroke(ctx, s, zoom);
  let labelAt: Point | null = null;
  // Lazy: formatting (toLocaleString) is costly — only run it for labels we actually draw.
  let text: (() => string) | null = null;

  switch (m.type) {
    case "rect": {
      path(ctx, outline(m).map(P), true);
      fillShape(ctx, s);
      ctx.stroke();
      if (cal && m.w * m.h > 0) {
        labelAt = P({ x: m.x + m.w / 2, y: m.y + m.h / 2 });
        text = () => measureArea(m.w * m.h, cal);
      }
      break;
    }
    case "cloud": {
      cloudPath(ctx, outline(m).map(P), CLOUD_CHORD_PT * zoom);
      fillShape(ctx, s);
      ctx.stroke();
      break;
    }
    case "polyline": {
      const pts = m.points.map(P);
      path(ctx, pts, m.closed);
      if (m.closed) fillShape(ctx, s);
      ctx.stroke();
      if (s.arrow && !m.closed && pts.length >= 2) {
        ctx.setLineDash([]);
        arrowHead(ctx, pts[pts.length - 2]!, pts[pts.length - 1]!, Math.max(9, w * 3.5), s.stroke);
      }
      // Travel distance (egress!) for open paths, area for closed zones.
      if (cal && m.points.length >= 2 && !isDraft) {
        text = () => (m.closed ? measureArea(polygonArea(m.points), cal) : measureLength(polylineLength(m.points), cal));
        labelAt = m.closed ? centroid(pts) : pathMidpoint(pts);
      }
      break;
    }
    case "hyperlink":
      break; // drawn by drawLink
    case "ellipse": {
      ellipsePath(ctx, m.x, m.y, m.w, m.h, P);
      fillShape(ctx, s);
      ctx.stroke();
      if (cal && m.w * m.h > 0) {
        labelAt = P({ x: m.x + m.w / 2, y: m.y + m.h / 2 });
        text = () => measureArea((Math.PI * m.w * m.h) / 4, cal);
      }
      break;
    }
    case "line": {
      const a = P(m.a);
      const b = P(m.b);
      line(ctx, [a, b]);
      ctx.setLineDash([]);
      const size = Math.max(9, w * 3.5);
      if (s.arrow) arrowHead(ctx, a, b, size, s.stroke);
      if (s.arrowStart) arrowHead(ctx, b, a, size, s.stroke);
      break;
    }
    case "ink": {
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (m.highlighter) ctx.globalCompositeOperation = "multiply";
      for (const path of m.paths) {
        const pts = path.map(P);
        if (pts.length === 1) {
          ctx.beginPath();
          ctx.arc(pts[0]!.x, pts[0]!.y, w / 2, 0, Math.PI * 2);
          ctx.fillStyle = s.stroke;
          ctx.fill();
        } else line(ctx, pts);
      }
      break;
    }
    case "highlight": {
      ctx.setLineDash([]);
      for (const q of m.quads) {
        const [sb, eb, et, st] = q.map(P) as [Point, Point, Point, Point];
        if (m.variant === "highlight") {
          ctx.globalCompositeOperation = "multiply";
          path(ctx, [sb, eb, et, st], true);
          ctx.fillStyle = s.stroke;
          ctx.fill();
        } else {
          const t = m.variant === "strikeout" ? 0.45 : 0.08;
          const a = { x: sb.x + (st.x - sb.x) * t, y: sb.y + (st.y - sb.y) * t };
          const b = { x: eb.x + (et.x - eb.x) * t, y: eb.y + (et.y - eb.y) * t };
          ctx.lineWidth = Math.max(1, Math.hypot(st.x - sb.x, st.y - sb.y) * 0.07);
          line(ctx, [a, b]);
        }
      }
      break;
    }
    case "text": {
      const pts = outline(m).map(P);
      path(ctx, pts, true);
      fillShape(ctx, s);
      if (s.width > 0) ctx.stroke();
      if (editing) break;
      const b = screenBoxOf(pts);
      const fs = (s.fontSize ?? DEFAULT_FONT_SIZE) * zoom;
      if (fs < 2) break; // unreadable — skip the text work at overview zoom
      ctx.save();
      ctx.beginPath();
      ctx.rect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      ctx.clip();
      ctx.font = `${fs}px ${CSS_FONT_FAMILY}`;
      ctx.fillStyle = s.stroke;
      ctx.textBaseline = "top";
      const pad = TEXT_PAD * zoom;
      const lines = wrapText(m.content, b.x1 - b.x0 - pad * 2, (t) => ctx.measureText(t).width);
      lines.forEach((l, i) => ctx.fillText(l, b.x0 + pad, b.y0 + pad + i * fs * LINE_HEIGHT));
      ctx.restore();
      break;
    }
    case "note": {
      const b = screenBoxOf(outline(m).map(P));
      noteIcon(ctx, b.x0, b.y0, b.x1 - b.x0, s);
      break;
    }
    case "length": {
      const a = P(m.a);
      const b = P(m.b);
      line(ctx, [a, b]);
      ctx.setLineDash([]);
      endTick(ctx, a, b, s.stroke);
      endTick(ctx, b, a, s.stroke);
      labelAt = midpoint(a, b);
      text = () => (cal ? measureLength(distance(m.a, m.b), cal) : "Not calibrated");
      break;
    }
  }
  ctx.restore();
  // LOD: at overview zoom thousands of labels are unreadable noise and the
  // single biggest paint cost — draw them only once the shape is legible.
  const extent = labelAt || status !== "none" ? screenExtent(m, P) : 0;
  if (labelAt && text && (isDraft || extent >= LABEL_MIN_PX))
    label(ctx, labelAt, text(), m.type === "length" && !cal ? "#64748b" : s.stroke);
  if (status !== "none" && !isDraft && extent >= 18) statusBadge(ctx, m, P, status, extent >= LABEL_MIN_PX);
}

/** Small status pill on the top-right corner of the shape (a dot when the shape is tiny on screen). */
function statusBadge(ctx: CanvasRenderingContext2D, m: Markup, P: (p: Point) => Point, status: keyof typeof STATUS_META, withText: boolean) {
  const { x1, y0 } = screenBox(m, P, 2);
  const meta = STATUS_META[status];
  ctx.save();
  ctx.font = "600 10px Inter, ui-sans-serif, system-ui, sans-serif";
  ctx.setLineDash([]);
  if (withText) {
    const text = meta.label;
    const w = ctx.measureText(text).width + 10;
    ctx.fillStyle = meta.color;
    ctx.beginPath();
    ctx.roundRect(x1 - w + 4, y0 - 8, w, 15, 7.5);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x1 - w + 9, y0 + 0);
  } else {
    ctx.fillStyle = meta.color;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x1, y0, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawLink(ctx: CanvasRenderingContext2D, m: HyperlinkMarkup, P: (p: Point) => Point, hot: boolean) {
  const q = m.quad.map(P);
  ctx.save();
  ctx.setLineDash([]);
  path(ctx, q, true);
  ctx.fillStyle = hot ? "rgba(37,99,235,0.16)" : "rgba(37,99,235,0.08)";
  ctx.fill();
  ctx.strokeStyle = hot ? "#2563eb" : "rgba(37,99,235,0.55)";
  ctx.lineWidth = hot ? 1.5 : 1;
  line(ctx, [q[0]!, q[1]!]); // underline along the text baseline side
  ctx.restore();
}

function linkTooltip(ctx: CanvasRenderingContext2D, m: HyperlinkMarkup, P: (p: Point) => Point, sheetName?: (page: number) => string | undefined) {
  const q = m.quad.map(P);
  const top = q.reduce((a, p) => (p.y < a.y ? p : a), q[0]!);
  const cx = q.reduce((s, p) => s + p.x, 0) / q.length;
  const sheet = sheetName?.(m.target.page) ?? m.target.sheet;
  const text = `→ ${m.target.detail ? `Detail ${m.target.detail} on ` : ""}${sheet} · page ${m.target.page + 1}`;
  label(ctx, { x: cx, y: top.y - 14 }, text, "#2563eb");
}

function screenBoxOf(pts: Point[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
}

/** Ellipse inscribed in a PDF-space box, projected (works on rotated sheets). */
function ellipsePath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, P: (p: Point) => Point) {
  const c = P({ x: x + w / 2, y: y + h / 2 });
  const ex = P({ x: x + w, y: y + h / 2 });
  const ey = P({ x: x + w / 2, y: y + h });
  const rx = Math.hypot(ex.x - c.x, ex.y - c.y);
  const ry = Math.hypot(ey.x - c.x, ey.y - c.y);
  ctx.beginPath();
  ctx.ellipse(c.x, c.y, Math.max(rx, 0.01), Math.max(ry, 0.01), Math.atan2(ex.y - c.y, ex.x - c.x), 0, Math.PI * 2);
}

/** Speech-bubble note icon in a size×size screen square. */
export function noteIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, s: MarkupStyle) {
  const r = size * 0.14;
  ctx.save();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + size - r, y);
  ctx.quadraticCurveTo(x + size, y, x + size, y + r);
  ctx.lineTo(x + size, y + size * 0.72 - r);
  ctx.quadraticCurveTo(x + size, y + size * 0.72, x + size - r, y + size * 0.72);
  ctx.lineTo(x + size * 0.42, y + size * 0.72);
  ctx.lineTo(x + size * 0.2, y + size);
  ctx.lineTo(x + size * 0.24, y + size * 0.72);
  ctx.lineTo(x + r, y + size * 0.72);
  ctx.quadraticCurveTo(x, y + size * 0.72, x, y + size * 0.72 - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fillStyle = s.fill ?? "#fde047";
  ctx.fill();
  ctx.strokeStyle = s.stroke;
  ctx.lineWidth = Math.max(1, size / 20);
  ctx.stroke();
  ctx.beginPath();
  for (const f of [0.24, 0.42]) {
    ctx.moveTo(x + size * 0.2, y + size * f);
    ctx.lineTo(x + size * 0.8, y + size * f);
  }
  ctx.stroke();
  ctx.restore();
}

function drawSearchHits(ctx: CanvasRenderingContext2D, hits: readonly Point[][], active: number, P: (p: Point) => Point) {
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  hits.forEach((q, i) => {
    path(ctx, q.map(P), true);
    ctx.fillStyle = i === active ? "rgba(249,115,22,0.75)" : "rgba(250,204,21,0.55)";
    ctx.fill();
  });
  ctx.restore();
}

function screenExtent(m: Markup, P: (p: Point) => Point) {
  const pts = outline(m).map(P);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return Math.max(x1 - x0, y1 - y0);
}

function screenBox(m: Markup, P: (p: Point) => Point, pad: number) {
  const pts = outline(m).map(P);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
}

function drawSelectionBox(ctx: CanvasRenderingContext2D, m: Markup, P: (p: Point) => Point) {
  const { x0, y0, x1, y1 } = screenBox(m, P, 6);
  ctx.save();
  ctx.strokeStyle = SELECT;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  ctx.restore();
}

/** Box handles (squares) on the bounds + vertex handles (circles) for lines/polylines. */
function drawHandles(ctx: CanvasRenderingContext2D, m: Markup, P: (p: Point) => Point) {
  ctx.save();
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = SELECT;
  ctx.fillStyle = "#fff";
  for (const h of handlesFor(m)) {
    const s = P(h.at);
    ctx.beginPath();
    if (h.kind === "vertex") ctx.arc(s.x, s.y, 4.5, 0, Math.PI * 2);
    else ctx.rect(s.x - 4, s.y - 4, 8, 8);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawRemoteSelection(
  ctx: CanvasRenderingContext2D,
  m: Markup,
  P: (p: Point) => Point,
  r: RemoteSelection,
  grabbing: boolean,
) {
  const { x0, y0, x1, y1 } = screenBox(m, P, 9);
  ctx.save();
  ctx.strokeStyle = r.color;
  ctx.lineWidth = grabbing ? 2 : 1.5;
  ctx.setLineDash(grabbing ? [] : [6, 3]);
  ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  // Name tag above the top-left corner.
  const text = grabbing ? `${r.name} · editing` : r.name;
  ctx.font = "600 11px Inter, ui-sans-serif, system-ui, sans-serif";
  const w = ctx.measureText(text).width + 10;
  ctx.setLineDash([]);
  ctx.fillStyle = r.color;
  ctx.beginPath();
  ctx.roundRect(x0, y0 - 18, w, 16, 4);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x0 + 5, y0 - 10);
  ctx.restore();
}

// ── primitives ────────────────────────────────────────────────────────────
function path(ctx: CanvasRenderingContext2D, pts: Point[], closed: boolean) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  if (closed) ctx.closePath();
}

function line(ctx: CanvasRenderingContext2D, pts: Point[]) {
  path(ctx, pts, false);
  ctx.stroke();
}

/**
 * Scalloped outline: each edge is split into ~equal chords and each chord
 * becomes a semicircle bulging outward. Winding is normalised to clockwise
 * (in y-down screen space) so "outward" is always the arc's bulge side.
 */
function cloudPath(ctx: CanvasRenderingContext2D, corners: Point[], chordPx: number) {
  let area = 0;
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % corners.length]!;
    area += a.x * b.y - b.x * a.y;
  }
  const pts = area < 0 ? [...corners].reverse() : corners;
  const chord = Math.max(6, chordPx);
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const n = Math.max(1, Math.round(distance(a, b) / chord));
    for (let k = 0; k < n; k++) {
      const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
      const q = { x: a.x + ((b.x - a.x) * (k + 1)) / n, y: a.y + ((b.y - a.y) * (k + 1)) / n };
      const c = midpoint(p, q);
      const start = Math.atan2(p.y - c.y, p.x - c.x);
      ctx.arc(c.x, c.y, distance(p, q) / 2, start, start + Math.PI, false);
    }
  }
  ctx.closePath();
}

function arrowHead(ctx: CanvasRenderingContext2D, from: Point, tip: Point, size: number, color: string) {
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(tip.x - size * Math.cos(ang - 0.42), tip.y - size * Math.sin(ang - 0.42));
  ctx.lineTo(tip.x - size * Math.cos(ang + 0.42), tip.y - size * Math.sin(ang + 0.42));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function pathMidpoint(pts: Point[]): Point {
  const total = polylineLength(pts);
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = distance(pts[i - 1]!, pts[i]!);
    if (acc + seg >= total / 2 && seg > 0) {
      const t = (total / 2 - acc) / seg;
      return { x: pts[i - 1]!.x + (pts[i]!.x - pts[i - 1]!.x) * t, y: pts[i - 1]!.y + (pts[i]!.y - pts[i - 1]!.y) * t };
    }
    acc += seg;
  }
  return pts[0]!;
}

function centroid(pts: Point[]): Point {
  const s = pts.reduce((a, p) => ({ x: a.x + p.x, y: a.y + p.y }), { x: 0, y: 0 });
  return { x: s.x / pts.length, y: s.y / pts.length };
}

/** Perpendicular tick at `p` (dimension-line style). */
function endTick(ctx: CanvasRenderingContext2D, p: Point, other: Point, color: string) {
  const len = Math.hypot(other.x - p.x, other.y - p.y) || 1;
  const nx = (-(other.y - p.y) / len) * 6;
  const ny = ((other.x - p.x) / len) * 6;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([]);
  line(ctx, [
    { x: p.x - nx, y: p.y - ny },
    { x: p.x + nx, y: p.y + ny },
  ]);
  ctx.restore();
}

function label(ctx: CanvasRenderingContext2D, at: Point, text: string, color: string) {
  ctx.save();
  ctx.font = "500 12px Inter, ui-sans-serif, system-ui, sans-serif";
  const w = ctx.measureText(text).width + 12;
  const h = 20;
  ctx.fillStyle = "rgba(255,255,255,0.94)";
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.roundRect(at.x - w / 2, at.y - h / 2, w, h, 6);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, at.x, at.y + 0.5);
  ctx.restore();
}
