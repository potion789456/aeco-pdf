/**
 * Draws markups as PDF vector operators. One painter, two destinations:
 *  - Flatten & Export appends the operators to the page content (baked in);
 *  - Save writes them as each annotation's appearance stream (/AP), so any
 *    PDF viewer shows exactly what our canvas shows.
 * Coordinates are PDF user space throughout — the space markups are stored in.
 */
import {
  LineCapStyle,
  LineJoinStyle,
  appendBezierCurve,
  beginText,
  closePath,
  endText,
  fill,
  fillAndStroke,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  setDashPattern,
  setFillingRgbColor,
  setFontAndSize,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  setTextMatrix,
  showText,
  stroke,
  type PDFFont,
  type PDFName,
  type PDFOperator,
} from "pdf-lib";
import { distance, polygonArea, polylineLength, type Point } from "../viewer/geometry";
import { measureArea, measureLength } from "../viewer/model/measure";
import { DEFAULT_FONT_SIZE, LINE_HEIGHT, TEXT_PAD, wrapText } from "../viewer/model/textLayout";
import { NOTE_SIZE, type Calibration, type Markup, type MarkupStyle } from "../viewer/model/types";

/** Where graphics-state and font resources get registered (page or form XObject). */
export interface PaintResources {
  gs(CA: number, ca: number, blend?: "Multiply"): PDFName;
  /** Resource name of the embedded Helvetica, or null if unavailable. */
  font(): PDFName | null;
}

/** Revision-cloud scallop chord on the sheet (pt) — same as the canvas renderer. */
const CLOUD_CHORD_PT = 18;
const LABEL_PT = 7;
const KAPPA = 0.5522847498;

export class MarkupPainter {
  ops: PDFOperator[] = [];
  /** Unit vectors, in PDF space, of the viewer's +x for this page's /Rotate ("up" is (-uy, ux)). */
  private readonly ux: number;
  private readonly uy: number;

  constructor(
    private res: PaintResources,
    private fontObj: PDFFont | null,
    rotationDeg: number,
  ) {
    const r = (((rotationDeg % 360) + 360) % 360) * (Math.PI / 180);
    this.ux = Math.round(Math.cos(r));
    this.uy = Math.round(Math.sin(r));
  }

  /** Paint one markup. `cal` → measurement labels (rect/ellipse/polyline area, length). */
  markup(m: Markup, cal: Calibration | undefined) {
    const s = m.style;
    const ops = this.ops;
    ops.push(pushGraphicsState());
    this.strokeStyle(s);
    switch (m.type) {
      case "rect":
        this.poly(corners(m.x, m.y, m.w, m.h), true);
        this.paint(s, true);
        ops.push(popGraphicsState());
        if (cal && m.w * m.h > 0) this.label({ x: m.x + m.w / 2, y: m.y + m.h / 2 }, measureArea(m.w * m.h, cal), s.stroke);
        return;
      case "ellipse":
        this.ellipse(m.x, m.y, m.w, m.h);
        this.paint(s, true);
        ops.push(popGraphicsState());
        if (cal && m.w * m.h > 0) this.label({ x: m.x + m.w / 2, y: m.y + m.h / 2 }, measureArea((Math.PI * m.w * m.h) / 4, cal), s.stroke);
        return;
      case "cloud":
        this.cloud(corners(m.x, m.y, m.w, m.h));
        this.paint(s, true);
        break;
      case "polyline": {
        this.poly(m.points, m.closed);
        this.paint(s, m.closed);
        if (s.arrow && !m.closed && m.points.length >= 2) {
          const n = m.points.length;
          this.arrow(m.points[n - 2]!, m.points[n - 1]!, Math.max(6, s.width * 3.5), s);
        }
        ops.push(popGraphicsState());
        if (cal && m.points.length >= 2)
          this.label(
            m.closed ? centroid(m.points) : pathMidpoint(m.points),
            m.closed ? measureArea(polygonArea(m.points), cal) : measureLength(polylineLength(m.points), cal),
            s.stroke,
          );
        return;
      }
      case "line": {
        this.poly([m.a, m.b], false);
        this.paint(s, false);
        const size = Math.max(6, s.width * 3.5);
        if (s.arrow) this.arrow(m.a, m.b, size, s);
        if (s.arrowStart) this.arrow(m.b, m.a, size, s);
        break;
      }
      case "length": {
        this.poly([m.a, m.b], false);
        ops.push(setGraphicsState(this.res.gs(s.opacity, s.opacity)), stroke());
        ops.push(setDashPattern([], 0));
        this.tick(m.a, m.b);
        this.tick(m.b, m.a);
        ops.push(popGraphicsState());
        this.label(
          { x: (m.a.x + m.b.x) / 2, y: (m.a.y + m.b.y) / 2 },
          cal ? measureLength(distance(m.a, m.b), cal) : "Not calibrated",
          cal ? s.stroke : "#64748b",
        );
        return;
      }
      case "ink": {
        ops.push(setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round), setDashPattern([], 0));
        ops.push(setGraphicsState(this.res.gs(s.opacity, s.opacity, m.highlighter ? "Multiply" : undefined)));
        for (const path of m.paths) {
          if (path.length === 1) {
            const p = path[0]!;
            this.poly([p, { x: p.x + 0.01, y: p.y }], false);
          } else this.poly(path, false);
          ops.push(stroke());
        }
        break;
      }
      case "highlight": {
        const [r, g, b] = rgbOf(s.stroke);
        ops.push(setDashPattern([], 0));
        for (const q of m.quads) {
          const [sb, eb, et, st] = q as [Point, Point, Point, Point];
          if (m.variant === "highlight") {
            ops.push(setFillingRgbColor(r, g, b), setGraphicsState(this.res.gs(1, s.opacity, "Multiply")));
            this.poly([sb, eb, et, st], true);
            ops.push(fill());
          } else {
            const t = m.variant === "strikeout" ? 0.45 : 0.08;
            const a = lerp(sb, st, t);
            const c = lerp(eb, et, t);
            ops.push(setLineWidth(Math.max(0.5, distance(sb, st) * 0.07)), setGraphicsState(this.res.gs(s.opacity, s.opacity)));
            this.poly([a, c], false);
            ops.push(stroke());
          }
        }
        break;
      }
      case "text": {
        this.poly(corners(m.x, m.y, m.w, m.h), true);
        if (s.fill) {
          const [r, g, b] = rgbOf(s.fill);
          ops.push(setFillingRgbColor(r, g, b), setGraphicsState(this.res.gs(s.opacity, s.opacity * (s.fillOpacity ?? 1))));
          ops.push(s.width > 0 ? fillAndStroke() : fill());
        } else if (s.width > 0) ops.push(setGraphicsState(this.res.gs(s.opacity, s.opacity)), stroke());
        else ops.push(closePath()); // nothing to paint; keep the operator stream valid
        this.textBlock(m.x, m.y, m.w, m.h, m.content, s.fontSize ?? DEFAULT_FONT_SIZE, s.stroke, s.opacity);
        break;
      }
      case "note":
        this.noteIcon(m.x, m.y, s);
        break;
      case "hyperlink":
        break;
    }
    ops.push(popGraphicsState());
  }

  // ── primitives ──
  private strokeStyle(s: MarkupStyle) {
    const w = Math.max(0, s.width);
    const d = Math.max(w, 0.5);
    const [r, g, b] = rgbOf(s.stroke);
    this.ops.push(
      setStrokingRgbColor(r, g, b),
      setLineWidth(w),
      setLineJoin(LineJoinStyle.Round),
      setLineCap(s.dash === "dotted" ? LineCapStyle.Round : LineCapStyle.Butt),
      setDashPattern(s.dash === "dashed" ? [d * 4, d * 2.5] : s.dash === "dotted" ? [0, d * 2.2] : [], 0),
    );
  }

  /** Fill (with fill opacity) and stroke the current path, or just stroke it. */
  private paint(s: MarkupStyle, closed: boolean) {
    if (closed && s.fill) {
      const [r, g, b] = rgbOf(s.fill);
      this.ops.push(setFillingRgbColor(r, g, b), setGraphicsState(this.res.gs(s.opacity, s.opacity * (s.fillOpacity ?? 1))), fillAndStroke());
    } else {
      this.ops.push(setGraphicsState(this.res.gs(s.opacity, s.opacity)), stroke());
    }
  }

  private poly(pts: readonly Point[], closed: boolean) {
    pts.forEach((p, i) => this.ops.push(i ? lineTo(p.x, p.y) : moveTo(p.x, p.y)));
    if (closed) this.ops.push(closePath());
  }

  private ellipse(x: number, y: number, w: number, h: number) {
    const rx = w / 2;
    const ry = h / 2;
    const cx = x + rx;
    const cy = y + ry;
    const kx = KAPPA * rx;
    const ky = KAPPA * ry;
    this.ops.push(
      moveTo(cx + rx, cy),
      appendBezierCurve(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry),
      appendBezierCurve(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy),
      appendBezierCurve(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry),
      appendBezierCurve(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy),
      closePath(),
    );
  }

  /** Scallops as pairs of quarter-circle Béziers, bulging outward (orientation-independent). */
  private cloud(pts: Point[]) {
    const ccw = signedArea(pts) > 0;
    this.ops.push(moveTo(pts[0]!.x, pts[0]!.y));
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const len = distance(a, b);
      const n = Math.max(1, Math.round(len / CLOUD_CHORD_PT));
      const tx = (b.x - a.x) / (len || 1);
      const ty = (b.y - a.y) / (len || 1);
      const nx = ccw ? ty : -ty;
      const ny = ccw ? -tx : tx;
      for (let k = 0; k < n; k++) {
        const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
        const q = { x: a.x + ((b.x - a.x) * (k + 1)) / n, y: a.y + ((b.y - a.y) * (k + 1)) / n };
        const r = distance(p, q) / 2;
        const c = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
        const top = { x: c.x + nx * r, y: c.y + ny * r };
        const k0 = KAPPA * r;
        this.ops.push(
          appendBezierCurve(p.x + nx * k0, p.y + ny * k0, top.x - tx * k0, top.y - ty * k0, top.x, top.y),
          appendBezierCurve(top.x + tx * k0, top.y + ty * k0, q.x + nx * k0, q.y + ny * k0, q.x, q.y),
        );
      }
    }
    this.ops.push(closePath());
  }

  private arrow(from: Point, tip: Point, size: number, s: MarkupStyle) {
    const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
    const [r, g, b] = rgbOf(s.stroke);
    this.ops.push(
      setDashPattern([], 0),
      setFillingRgbColor(r, g, b),
      setGraphicsState(this.res.gs(s.opacity, s.opacity)),
      moveTo(tip.x, tip.y),
      lineTo(tip.x - size * Math.cos(ang - 0.42), tip.y - size * Math.sin(ang - 0.42)),
      lineTo(tip.x - size * Math.cos(ang + 0.42), tip.y - size * Math.sin(ang + 0.42)),
      closePath(),
      fill(),
    );
  }

  /** Dimension-line tick, 3 pt each side. */
  private tick(p: Point, other: Point) {
    const len = distance(p, other) || 1;
    const nx = (-(other.y - p.y) / len) * 3;
    const ny = ((other.x - p.x) / len) * 3;
    this.ops.push(moveTo(p.x - nx, p.y - ny), lineTo(p.x + nx, p.y + ny), stroke());
  }

  /** Viewer-aligned frame: P(x, y) with x to the viewer's right and y viewer-up, from `o`. */
  private frame(o: Point) {
    const { ux, uy } = this;
    return (x: number, y: number): Point => ({ x: o.x + x * ux - y * uy, y: o.y + x * uy + y * ux });
  }

  /** The box's extent in viewer orientation: top-left corner, width, height. */
  private viewerBox(x: number, y: number, w: number, h: number) {
    const pts = corners(x, y, w, h);
    // Top-left in viewer terms: the corner maximising "up" and minimising "right".
    const right = (p: Point) => p.x * this.ux + p.y * this.uy;
    const up = (p: Point) => -p.x * this.uy + p.y * this.ux;
    const tl = pts.reduce((a, p) => (up(p) - right(p) > up(a) - right(a) ? p : a), pts[0]!);
    const vw = this.ux !== 0 ? w : h;
    const vh = this.ux !== 0 ? h : w;
    return { tl, vw, vh };
  }

  private textBlock(x: number, y: number, w: number, h: number, content: string, size: number, color: string, opacity: number) {
    const font = this.fontObj;
    const key = this.res.font();
    if (!font || !key || !content) return;
    const { tl, vw, vh } = this.viewerBox(x, y, w, h);
    const P = this.frame(tl);
    const lines = wrapText(content, vw - TEXT_PAD * 2, (t) => font.widthOfTextAtSize(winAnsiSafe(font, t), size));
    const [r, g, b] = rgbOf(color);
    const lh = size * LINE_HEIGHT;
    this.ops.push(setFillingRgbColor(r, g, b), setGraphicsState(this.res.gs(opacity, opacity)), beginText(), setFontAndSize(key, size));
    lines.forEach((line, i) => {
      const baselineDown = TEXT_PAD + i * lh + size * 0.86;
      if (baselineDown > vh + size * 0.2) return; // clipped, like the canvas
      const o = P(TEXT_PAD, -baselineDown);
      this.ops.push(setTextMatrix(this.ux, this.uy, -this.uy, this.ux, o.x, o.y), showText(font.encodeText(winAnsiSafe(font, line))));
    });
    this.ops.push(endText());
  }

  private noteIcon(x: number, y: number, s: MarkupStyle) {
    const { tl } = this.viewerBox(x, y, NOTE_SIZE, NOTE_SIZE);
    const S = NOTE_SIZE;
    const P = this.frame(tl);
    const pt = (a: number, b: number) => P(a * S, -b * S); // a right, b down (0..1)
    const r = 0.14;
    const [fr, fg, fb] = rgbOf(s.fill ?? "#fde047");
    this.ops.push(setDashPattern([], 0), setLineWidth(S / 20), setFillingRgbColor(fr, fg, fb), setGraphicsState(this.res.gs(s.opacity, s.opacity)));
    const outline: [number, number][] = [
      [r, 0], [1 - r, 0], [1, r], [1, 0.72 - r], [1 - r, 0.72], [0.42, 0.72], [0.2, 1], [0.24, 0.72], [r, 0.72], [0, 0.72 - r], [0, r],
    ];
    outline.forEach(([a, b], i) => {
      const p = pt(a, b);
      this.ops.push(i ? lineTo(p.x, p.y) : moveTo(p.x, p.y));
    });
    this.ops.push(closePath(), fillAndStroke());
    for (const f of [0.24, 0.42]) {
      const a = pt(0.2, f);
      const b = pt(0.8, f);
      this.ops.push(moveTo(a.x, a.y), lineTo(b.x, b.y), stroke());
    }
  }

  /** White rounded "pill" with coloured text, centred on `at`, upright for the page rotation. */
  private label(at: Point, raw: string, color: string) {
    const font = this.fontObj;
    const key = this.res.font();
    if (!font || !key) return;
    const text = winAnsiSafe(font, raw);
    const w = font.widthOfTextAtSize(text, LABEL_PT) + 5;
    const h = LABEL_PT + 4;
    const P = this.frame(at);
    const [r, g, b] = rgbOf(color);
    this.ops.push(pushGraphicsState(), setGraphicsState(this.res.gs(1, 0.94)), setFillingRgbColor(1, 1, 1));
    this.ops.push(setStrokingRgbColor(r, g, b), setLineWidth(0.4), setDashPattern([], 0));
    roundRect(this.ops, (x, y) => P(x, y), -w / 2, -h / 2, w, h, 2.5);
    this.ops.push(fillAndStroke(), setGraphicsState(this.res.gs(1, 1)));
    const o = P(-w / 2 + 2.5, -LABEL_PT * 0.35);
    this.ops.push(
      setFillingRgbColor(r, g, b),
      beginText(),
      setFontAndSize(key, LABEL_PT),
      setTextMatrix(this.ux, this.uy, -this.uy, this.ux, o.x, o.y),
      showText(font.encodeText(text)),
      endText(),
      popGraphicsState(),
    );
  }
}

function roundRect(ops: PDFOperator[], P: (x: number, y: number) => Point, x: number, y: number, w: number, h: number, r: number) {
  const k = KAPPA * r;
  const seg: { to: [number, number]; c?: [[number, number], [number, number]] }[] = [
    { to: [x + w - r, y] },
    { to: [x + w, y + r], c: [[x + w - r + k, y], [x + w, y + r - k]] },
    { to: [x + w, y + h - r] },
    { to: [x + w - r, y + h], c: [[x + w, y + h - r + k], [x + w - r + k, y + h]] },
    { to: [x + r, y + h] },
    { to: [x, y + h - r], c: [[x + r - k, y + h], [x, y + h - r + k]] },
    { to: [x, y + r] },
    { to: [x + r, y], c: [[x, y + r - k], [x + r - k, y]] },
  ];
  const s0 = P(x + r, y);
  ops.push(moveTo(s0.x, s0.y));
  for (const s of seg) {
    const t = P(...s.to);
    if (!s.c) ops.push(lineTo(t.x, t.y));
    else {
      const c1 = P(...s.c[0]);
      const c2 = P(...s.c[1]);
      ops.push(appendBezierCurve(c1.x, c1.y, c2.x, c2.y, t.x, t.y));
    }
  }
  ops.push(closePath());
}

// ── helpers ──────────────────────────────────────────────────────────────────
export const corners = (x: number, y: number, w: number, h: number): Point[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

export function rgbOf(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.replace(/./g, (c) => c + c) : h.padEnd(6, "0");
  const n = parseInt(full.slice(0, 6), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function signedArea(pts: readonly Point[]) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function centroid(pts: readonly Point[]): Point {
  const s = pts.reduce((a, p) => ({ x: a.x + p.x, y: a.y + p.y }), { x: 0, y: 0 });
  return { x: s.x / pts.length, y: s.y / pts.length };
}

function pathMidpoint(pts: readonly Point[]): Point {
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

/**
 * The standard 14 fonts only cover WinAnsi (Latin-1-ish). Characters the font
 * can't encode (e.g. Chinese) become "?" in the drawn appearance rather than
 * failing the save; the real text is still stored in the annotation.
 */
export function winAnsiSafe(font: PDFFont, text: string): string {
  const t = text.replace(/[   ]/g, " ");
  try {
    font.encodeText(t);
    return t;
  } catch {
    return [...t]
      .map((ch) => {
        try {
          font.encodeText(ch);
          return ch;
        } catch {
          return "?";
        }
      })
      .join("");
  }
}
