import { distance, polygonArea, polylineLength } from "../geometry";
import { ellipsePerimeter } from "./markupGeometry";
import { MM_PER_UNIT } from "./measure";
import { STATUS_META, type Calibration, type CustomColumn, type DrawableMarkup, type Markup, type MarkupComment, type MarkupStatus } from "./types";

/**
 * Quantity takeoff: turns markups into table rows with real-world quantities.
 * Pure functions — unit-tested without a browser, reused by the Markups List,
 * CSV export and (Phase 6) the AI service.
 */
export type UnitSystem = "metric" | "imperial";

export const UNITS: Record<UnitSystem, { length: string; area: string; perMetre: number }> = {
  metric: { length: "m", area: "m²", perMetre: 1 },
  imperial: { length: "ft", area: "ft²", perMetre: 1 / 0.3048 },
};

export interface TakeoffRow {
  id: string;
  page: number;
  type: Markup["type"];
  subject: string;
  label: string;
  author: string;
  createdAt: number;
  status: MarkupStatus;
  /** "Accepted" etc. — what Group by Status and CSV show. */
  statusLabel: string;
  /** Latest status change, e.g. "Ben · 28 Sep 2026". */
  statusBy: string;
  /** Length (open paths/lines) or perimeter (closed shapes), in display units; null if uncalibrated. */
  length: number | null;
  /** Area of closed shapes in display units²; null for open paths or uncalibrated pages. */
  area: number | null;
  count: 1;
  comments: number;
  lastComment: string;
  /** Custom column values (text/number as entered, formulas evaluated). */
  custom: Record<string, string | number | null>;
  /** Formula errors per column id, for a tooltip. */
  errors?: Record<string, string>;
}

const TYPE_LABEL: Record<DrawableMarkup["type"], string> = {
  rect: "Rectangle",
  cloud: "Revision Cloud",
  polyline: "Polyline",
  length: "Length",
  ellipse: "Ellipse",
  line: "Line",
  ink: "Pen",
  highlight: "Highlight",
  text: "Text Box",
  note: "Note",
};

/** Raw geometric quantities in PDF points / points². */
export function rawQuantities(m: DrawableMarkup): { length: number | null; area: number | null } {
  switch (m.type) {
    case "ellipse":
      return { length: ellipsePerimeter(m.w, m.h), area: (Math.PI * m.w * m.h) / 4 };
    case "line":
      return { length: distance(m.a, m.b), area: null };
    case "ink":
      return { length: m.paths.reduce((s, p) => s + polylineLength(p), 0), area: null };
    case "highlight":
    case "text":
    case "note":
      return { length: null, area: null };
    case "rect":
    case "cloud":
      return { length: 2 * (m.w + m.h), area: m.w * m.h };
    case "length":
      return { length: distance(m.a, m.b), area: null };
    case "polyline":
      return m.closed
        ? { length: polylineLength(m.points, true), area: polygonArea(m.points) }
        : { length: polylineLength(m.points), area: null };
  }
}

/** Display units per PDF point for a calibrated page (metric → m, imperial → ft). */
export function unitsPerPoint(cal: Calibration | undefined, system: UnitSystem): number | null {
  if (!cal) return null;
  const metresPerPoint = (cal.realPerPoint * MM_PER_UNIT[cal.unit]) / 1000;
  return metresPerPoint * UNITS[system].perMetre;
}

export interface TakeoffInputs {
  markups: readonly Markup[];
  calibration(page: number): Calibration | undefined;
  columns: readonly CustomColumn[];
  comments: ReadonlyMap<string, MarkupComment[]>;
  units: UnitSystem;
}

/**
 * Build rows. `cache` (WeakMap keyed by the immutable markup snapshot) means a
 * drag that changes ONE markup rebuilds ONE row: every other row keeps its
 * object identity, so memoised row components don't re-render.
 */
export function buildRows(input: TakeoffInputs, cache?: WeakMap<Markup, { key: string; row: TakeoffRow }>): TakeoffRow[] {
  const formulas = input.columns
    .filter((c) => c.type === "formula")
    .map((c) => ({ c, ast: tryParse(c.formula ?? "") }));
  const colSig = input.columns.map((c) => `${c.id}:${c.type}:${c.key}:${c.formula ?? ""}`).join("|");

  // Hyperlinks are navigation, not takeoff items — they never appear in the list.
  const drawn = input.markups.filter((m): m is DrawableMarkup => m.type !== "hyperlink");
  return drawn.map((m) => {
    const cal = input.calibration(m.page);
    const k = unitsPerPoint(cal, input.units);
    const comments = input.comments.get(m.id);
    const key = `${k}|${colSig}|${comments?.length ?? 0}`;
    const hit = cache?.get(m);
    if (hit && hit.key === key) return hit.row;

    const q = rawQuantities(m);
    const row: TakeoffRow = {
      id: m.id,
      page: m.page,
      type: m.type,
      subject: m.subject ?? TYPE_LABEL[m.type],
      // Text boxes, notes and highlights show their words when there's no label.
      label: m.label || ("content" in m && m.content ? m.content.replace(/\s+/g, " ").slice(0, 120) : ""),
      author: m.author,
      createdAt: m.createdAt,
      status: m.status ?? "none",
      statusLabel: STATUS_META[m.status ?? "none"].label,
      statusBy: lastEvent(m),
      length: k === null || q.length === null ? null : q.length * k,
      area: k === null || q.area === null ? null : q.area * k * k,
      count: 1,
      comments: comments?.length ?? 0,
      lastComment: comments?.[comments.length - 1]?.text ?? "",
      custom: {},
    };

    // Plain values first, then formulas in column order (a formula may use earlier formulas).
    const vars: Record<string, number> = { area: row.area ?? 0, length: row.length ?? 0, count: 1, page: m.page + 1 };
    for (const c of input.columns) {
      if (c.type === "formula") continue;
      const v = m.fields?.[c.id];
      row.custom[c.id] = v ?? null;
      if (c.type === "number") vars[c.key] = typeof v === "number" ? v : Number(v) || 0;
    }
    for (const { c, ast } of formulas) {
      if (ast.error) {
        row.custom[c.id] = null;
        (row.errors ??= {})[c.id] = ast.error;
        continue;
      }
      try {
        const v = evaluate(ast.node!, vars);
        row.custom[c.id] = Number.isFinite(v) ? v : null;
        vars[c.key] = Number.isFinite(v) ? v : 0;
      } catch (e) {
        row.custom[c.id] = null;
        (row.errors ??= {})[c.id] = (e as Error).message;
      }
    }
    cache?.set(m, { key, row });
    return row;
  });
}

const SHORT_DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
function lastEvent(m: Markup): string {
  const ev = m.history?.[m.history.length - 1];
  return ev ? `${ev.by} · ${SHORT_DATE.format(ev.at)}` : "";
}

/** Identifier for a new column: "Cost per m²" → "cost_per_m2", unique among `taken`. */
export function columnKey(name: string, taken: readonly string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/²/g, "2")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^(\d)/, "c_$1") || "col";
  let key = base;
  for (let i = 2; taken.includes(key) || RESERVED.has(key); i++) key = `${base}_${i}`;
  return key;
}
const RESERVED = new Set(["area", "length", "count", "page"]);

// ── tiny formula language ────────────────────────────────────────────────────
// expr   := term (("+"|"-") term)*
// term   := factor (("*"|"/") factor)*
// factor := number | ident | "(" expr ")" | "-" factor | fn "(" expr ("," expr)* ")"
// fns    := min, max, round, ceil, floor, abs
// No eval, no property access, no globals — safe to evaluate formulas typed by anyone in the room.
type Node =
  | { k: "num"; v: number }
  | { k: "var"; name: string }
  | { k: "neg"; a: Node }
  | { k: "bin"; op: "+" | "-" | "*" | "/"; a: Node; b: Node }
  | { k: "fn"; name: string; args: Node[] };

const FNS: Record<string, (...a: number[]) => number> = {
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
  ceil: Math.ceil,
  floor: Math.floor,
  round: (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d,
};

export function parseFormula(src: string): Node {
  const toks = src.match(/\d*\.?\d+(?:e[+-]?\d+)?|[A-Za-z_][A-Za-z0-9_]*|[-+*/(),]|\S/g) ?? [];
  let i = 0;
  const peek = () => toks[i];
  const eat = (t?: string) => {
    const tok = toks[i++];
    if (t && tok !== t) throw new Error(`Expected "${t}"${tok ? ` but found "${tok}"` : ""}`);
    if (tok === undefined) throw new Error("Unexpected end of formula");
    return tok;
  };
  const expr = (): Node => {
    let n = term();
    while (peek() === "+" || peek() === "-") n = { k: "bin", op: eat() as "+" | "-", a: n, b: term() };
    return n;
  };
  const term = (): Node => {
    let n = factor();
    while (peek() === "*" || peek() === "/") n = { k: "bin", op: eat() as "*" | "/", a: n, b: factor() };
    return n;
  };
  const factor = (): Node => {
    const t = eat();
    if (t === "-") return { k: "neg", a: factor() };
    if (t === "(") {
      const n = expr();
      eat(")");
      return n;
    }
    if (/^\d|^\./.test(t)) return { k: "num", v: Number(t) };
    if (/^[A-Za-z_]/.test(t)) {
      if (peek() === "(") {
        if (!FNS[t.toLowerCase()]) throw new Error(`Unknown function "${t}"`);
        eat("(");
        const args = [expr()];
        while (peek() === ",") {
          eat(",");
          args.push(expr());
        }
        eat(")");
        return { k: "fn", name: t.toLowerCase(), args };
      }
      return { k: "var", name: t };
    }
    throw new Error(`Unexpected "${t}"`);
  };
  if (!toks.length) throw new Error("Empty formula");
  const n = expr();
  if (i < toks.length) throw new Error(`Unexpected "${toks[i]}"`);
  return n;
}

export function tryParse(src: string): { node?: Node; error?: string } {
  try {
    return { node: parseFormula(src) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export function evaluate(n: Node, vars: Readonly<Record<string, number>>): number {
  switch (n.k) {
    case "num":
      return n.v;
    case "var":
      if (!(n.name in vars)) throw new Error(`Unknown name "${n.name}"`);
      return vars[n.name]!;
    case "neg":
      return -evaluate(n.a, vars);
    case "fn":
      return FNS[n.name]!(...n.args.map((a) => evaluate(a, vars)));
    case "bin": {
      const a = evaluate(n.a, vars);
      const b = evaluate(n.b, vars);
      return n.op === "+" ? a + b : n.op === "-" ? a - b : n.op === "*" ? a * b : a / b;
    }
  }
}

/** Names a formula may reference, for the column editor's hint. */
export function formulaVariables(columns: readonly CustomColumn[]): string[] {
  return ["area", "length", "count", ...columns.filter((c) => c.type !== "text").map((c) => c.key)];
}
