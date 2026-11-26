/**
 * Sheet-reference detection for Batch Link. Pure functions, no DOM and no
 * pdf.js, so the same code runs in the link Web Worker and in the unit tests.
 *
 *   pdf.js text runs ─▶ buildLines (rotation-aware, char-level positions)
 *                    ─▶ findRefs (regex over each line, highest-priority wins)
 *                    ─▶ quads in PDF user space (exact sub-string extents)
 *                    ─▶ sheet-number candidates for this page's title block
 *
 *   all pages ─▶ buildSheetIndex (bookmarks > page labels > title block)
 *             ─▶ resolveRefs (sheet key → page; drop self-links and unknowns)
 */

// ── text runs ────────────────────────────────────────────────────────────────
/**
 * pdf.js text items, packed for cheap postMessage: `text` joins every item's
 * string with \u0001 and `nums` holds 8 numbers per item:
 * [a, b, c, d, e, f] (text → PDF user-space transform), width, height (user units).
 */
export interface PackedText {
  text: string;
  nums: Float64Array;
}

export interface TextRun {
  s: string;
  t: readonly [number, number, number, number, number, number];
  w: number;
  h: number;
}

export const SEP = "\u0001";

export function packRuns(runs: readonly TextRun[]): PackedText {
  const nums = new Float64Array(runs.length * 8);
  runs.forEach((r, i) => {
    nums.set(r.t, i * 8);
    nums[i * 8 + 6] = r.w;
    nums[i * 8 + 7] = r.h;
  });
  return { text: runs.map((r) => r.s.replaceAll(SEP, " ")).join(SEP), nums };
}

export function unpackRuns(p: PackedText): TextRun[] {
  const strs = p.text.split(SEP);
  const out: TextRun[] = [];
  for (let i = 0; i < strs.length; i++) {
    const n = p.nums.subarray(i * 8, i * 8 + 8);
    out.push({ s: strs[i]!, t: [n[0]!, n[1]!, n[2]!, n[3]!, n[4]!, n[5]!], w: n[6]!, h: n[7]! });
  }
  return out;
}

// ── lines ────────────────────────────────────────────────────────────────────
/**
 * A visual line of text in one direction. Positions are measured in the
 * line's own frame: `along` the text direction u and `base` along the normal
 * n (PDF user space, so on an unrotated page n points up).
 */
export interface Line {
  str: string;
  /** Direction bucket in whole degrees (0 = left-to-right horizontal). */
  angle: number;
  ux: number;
  uy: number;
  base: number;
  /** Font size (tallest run). */
  h: number;
  /** Per-character start/end along u. */
  starts: number[];
  ends: number[];
}

const deg = (rad: number) => (((Math.round((rad * 180) / Math.PI) % 360) + 360) % 360);

export function buildLines(runs: readonly TextRun[]): Line[] {
  type R = { s: string; angle: number; ux: number; uy: number; along: number; base: number; w: number; h: number };
  const byAngle = new Map<number, R[]>();
  for (const r of runs) {
    if (!r.s || !r.s.trim()) continue;
    const [a, b, c, d, e, f] = r.t;
    const scale = Math.hypot(a, b);
    if (!(scale > 0) || !(r.w > 0)) continue;
    const ux = a / scale;
    const uy = b / scale;
    const h = r.h > 0 ? r.h : Math.hypot(c, d);
    if (!(h > 0)) continue;
    const angle = deg(Math.atan2(uy, ux));
    const nx = -uy;
    const ny = ux;
    const R: R = { s: r.s, angle, ux, uy, along: e * ux + f * uy, base: e * nx + f * ny, w: r.w, h };
    let list = byAngle.get(angle);
    if (!list) byAngle.set(angle, (list = []));
    list.push(R);
  }

  const lines: Line[] = [];
  for (const [angle, list] of byAngle) {
    list.sort((p, q) => p.base - q.base || p.along - q.along);
    // Rows: runs whose baselines agree within a third of the font size.
    let row: R[] = [];
    const flushRow = () => {
      row.sort((p, q) => p.along - q.along);
      let cur: Line | null = null;
      let lastEnd = -Infinity;
      for (const r of row) {
        const gap = r.along - lastEnd;
        if (!cur || gap > r.h * 1.2 || gap < -r.h * 2) {
          if (cur) lines.push(cur);
          cur = { str: "", angle, ux: r.ux, uy: r.uy, base: r.base, h: r.h, starts: [], ends: [] };
        } else if (gap > r.h * 0.18 && !cur.str.endsWith(" ") && !r.s.startsWith(" ")) {
          cur.str += " ";
          cur.starts.push(lastEnd);
          cur.ends.push(r.along);
        }
        const cw = r.w / r.s.length;
        for (let i = 0; i < r.s.length; i++) {
          cur.starts.push(r.along + i * cw);
          cur.ends.push(r.along + (i + 1) * cw);
        }
        cur.str += r.s;
        cur.h = Math.max(cur.h, r.h);
        lastEnd = Math.max(lastEnd, r.along + r.w);
      }
      if (cur) lines.push(cur);
      row = [];
    };
    for (const r of list) {
      if (row.length && Math.abs(r.base - row[0]!.base) > Math.min(r.h, row[0]!.h) * 0.35) flushRow();
      row.push(r);
    }
    flushRow();
  }
  return lines;
}

/** PDF-space quad for chars [i, j) of a line, padded a little so it's easy to click. */
export function quadOf(line: Line, i: number, j: number, pad = 0.12): number[] {
  const a0 = line.starts[i]! - line.h * pad;
  const a1 = line.ends[j - 1]! + line.h * pad;
  return quadFrom(line, a0, a1, line.base - line.h * (0.25 + pad), line.base + line.h * (0.85 + pad));
}

function quadFrom(line: Pick<Line, "ux" | "uy">, a0: number, a1: number, b0: number, b1: number): number[] {
  const { ux, uy } = line;
  const nx = -uy;
  const ny = ux;
  const P = (a: number, b: number) => [a * ux + b * nx, a * uy + b * ny];
  // start-bottom, end-bottom, end-top, start-top
  return [...P(a0, b0), ...P(a1, b0), ...P(a1, b1), ...P(a0, b1)];
}

// ── patterns ─────────────────────────────────────────────────────────────────
/**
 * One sheet number. Covers the common conventions:
 *   ISO 19650 container ids   PRJ-AED-ZZ-01-DR-A-1001
 *   US NCS / AIA              A-101  A101  AD-101  FP-1001  A2-101  A-101A
 *   decimal series            A1.01  A-5.01  M2.10
 *   short, hyphenated         A-01   S-1
 * Deliberately NOT a bare word+number ("RM 101"): too many room tags and grid
 * labels look like that. Anything matched must also exist in the sheet index
 * before it becomes a link, which filters the rest (room B-101 ≠ a sheet).
 */
const SN =
  String.raw`(?:[A-Z0-9]{2,8}(?:-[A-Z0-9]{1,8}){5,7}` +
  String.raw`|[A-Z]{1,3}\d?-?\d{3,4}[A-Z]?` +
  String.raw`|[A-Z]{1,3}-?\d{1,3}\.\d{1,3}[A-Z]?` +
  String.raw`|[A-Z]{1,3}-\d{1,2}[A-Z]?)`;
const KW = String.raw`(?:SHEETS?|SHT\.?|DWGS?\.?|DRAWINGS?|DRGS?\.?)`;
const SEE = String.raw`(?:SEE|REFER\s+TO|REFER|REF\.?)`;
const DET = String.raw`(?:DETAIL|DET\.?|SECTION|SECT?\.?|ELEVATION|ELEV\.?)`;
const END = String.raw`(?![A-Z0-9])`;
const START = String.raw`(?<![A-Z0-9\/.\-])`;

export type RefKind = "detail" | "keyword" | "page" | "bare" | "bubble";

const PATTERNS: { kind: RefKind; re: RegExp }[] = [
  // "4/A-501", "DETAIL 4/M-200", "12 / A5.01"
  { kind: "detail", re: new RegExp(String.raw`${START}(?:${DET}\s*)?(?<detail>[A-Z]?\d{1,3}[A-Z]?)\s?\/\s?(?<sheet>${SN})${END}`, "g") },
  // "DETAIL 4 ON A-501", "SECTION B OF SHEET S-201"
  {
    kind: "detail",
    re: new RegExp(String.raw`${START}${DET}\s+(?<detail>[A-Z]?\d{1,3}[A-Z]?)\s+(?:ON|OF|AT)\s+(?:${KW}\s*(?:NO\.?\s*)?)?(?<sheet>${SN})${END}`, "g"),
  },
  // "SEE SHEET A-201", "REFER TO DWG. NO. M-200", "SHT A3.02", "REFER TO A-101"
  {
    kind: "keyword",
    re: new RegExp(
      String.raw`${START}(?:${SEE}\s+(?:${KW}\s*(?:NO\.?|NUMBER|#)?\s*)?|${KW}\s*(?:NO\.?|NUMBER|#)?\s*)(?<sheet>${SN})${END}`,
      "g",
    ),
  },
  // "SEE SHEET 03", "REFER TO DRAWING 12", "SEE PAGE 4" — plain numbers need the "see" verb.
  {
    kind: "page",
    re: new RegExp(String.raw`${START}${SEE}\s+(?<kw>${KW}|PAGE|PG\.?)\s*(?:NO\.?|NUMBER|#)?\s*(?<num>\d{1,4})(?![\d.]|\s*OF\s+\d)`, "g"),
  },
  // Anything that looks like a sheet number on its own (callout bubbles, drawing lists).
  { kind: "bare", re: new RegExp(String.raw`${START}(?<sheet>${SN})${END}`, "g") },
];

const TITLE_LABEL = /\b(?:SHEET|DRAWING|DWG\.?|DRG\.?)\s*(?:NO\b|NUMBER|#)/;
const SHORT_DETAIL = /^[A-Z]?\d{1,3}[A-Z]?$/;

export interface FoundRef {
  kind: RefKind;
  /** Sheet number as printed ("M-200"), or null for "SEE SHEET 03" style numeric refs. */
  sheet: string | null;
  /** Numeric sheet / page reference ("03" → 3). */
  num?: number;
  /** True when the reference named a page ("SEE PAGE 4") rather than a sheet. */
  isPage?: boolean;
  detail?: string;
  text: string;
  /** PDF user-space quad, 8 numbers (see HyperlinkMarkup.quad). */
  quad: number[];
}

export interface SheetCandidate {
  sheet: string;
  score: number;
}

export interface PageRefs {
  page: number;
  refs: FoundRef[];
  /** Best guesses for this page's own sheet number (title block), best first. */
  candidates: SheetCandidate[];
  lines: number;
}

export interface PageFrame {
  /** PDF user space → view space (y-down, rotated) at scale 1. */
  viewTransform: readonly number[];
  width: number;
  height: number;
}

/** ASCII-only uppercase: keeps string length identical, so char positions still line up. */
const upper = (s: string) => s.replace(/[a-z]/g, (c) => c.toUpperCase());

/** Parse one page. This is what the worker runs. */
export function parsePage(page: number, runs: readonly TextRun[], frame: PageFrame): PageRefs {
  const lines = buildLines(runs);
  const refs: FoundRef[] = [];
  const cands = new Map<string, number>();

  // Title-block labels ("SHEET NO.", "DRAWING NUMBER") boost nearby numbers.
  const labels = lines.filter((l) => TITLE_LABEL.test(upper(l.str)));

  for (const line of lines) {
    const str = upper(line.str);
    const used = new Uint8Array(str.length);
    for (const { kind, re } of PATTERNS) {
      re.lastIndex = 0;
      for (let m = re.exec(str); m; m = re.exec(str)) {
        const i = m.index;
        const j = i + m[0].length;
        if (j === i) {
          re.lastIndex++;
          continue;
        }
        let clash = false;
        for (let k = i; k < j && !clash; k++) clash = used[k] === 1;
        if (clash) continue;
        used.fill(1, i, j);
        const g = m.groups ?? {};
        const ref: FoundRef = { kind, sheet: g.sheet ?? null, text: line.str.slice(i, j).trim(), quad: quadOf(line, i, j) };
        if (g.detail) ref.detail = g.detail;
        if (g.num) {
          ref.num = Number(g.num);
          ref.isPage = /^P/.test(g.kw ?? "");
        }
        refs.push(ref);

        // Title-block candidate scoring (the page's own number is big, bottom-right, near "SHEET NO.").
        if (ref.sheet && (kind === "bare" || kind === "keyword")) {
          const score = candidateScore(line, i, j, str, frame, labels);
          const key = ref.sheet;
          cands.set(key, Math.max(cands.get(key) ?? 0, score));
        }
      }
    }
  }

  // Detail bubbles: a detail number sitting just above a standalone sheet number.
  const byAngle = new Map<number, Line[]>();
  for (const l of lines) (byAngle.get(l.angle) ?? byAngle.set(l.angle, []).get(l.angle)!).push(l);
  for (const ref of refs) {
    if (ref.kind !== "bare" || !ref.sheet) continue;
    const line = lines.find((l) => l.str.trim() === ref.text && sameQuadLine(l, ref));
    if (!line) continue;
    const mid = (line.starts[0]! + line.ends[line.ends.length - 1]!) / 2;
    const above = (byAngle.get(line.angle) ?? []).find((o) => {
      if (o === line || !SHORT_DETAIL.test(upper(o.str.trim()))) return false;
      const dy = o.base - line.base;
      const omid = (o.starts[0]! + o.ends[o.ends.length - 1]!) / 2;
      return dy > line.h * 0.6 && dy < Math.max(line.h, o.h) * 3 && Math.abs(omid - mid) < line.h * 1.5;
    });
    if (!above) continue;
    ref.kind = "bubble";
    ref.detail = upper(above.str.trim());
    const a0 = Math.min(line.starts[0]!, above.starts[0]!) - line.h * 0.3;
    const a1 = Math.max(line.ends[line.ends.length - 1]!, above.ends[above.ends.length - 1]!) + line.h * 0.3;
    ref.quad = quadFrom(line, a0, a1, line.base - line.h * 0.45, above.base + above.h * 1.05);
  }

  const candidates = [...cands].map(([sheet, score]) => ({ sheet, score })).sort((a, b) => b.score - a.score).slice(0, 5);
  return { page, refs, candidates, lines: lines.length };
}

function sameQuadLine(l: Line, ref: FoundRef) {
  // The bare ref's quad starts at this line's first char (± padding).
  const x = ref.quad[0]! * l.ux + ref.quad[1]! * l.uy;
  return Math.abs(x - (l.starts[0]! - l.h * 0.12)) < l.h * 0.5;
}

function candidateScore(line: Line, i: number, j: number, str: string, frame: PageFrame, labels: readonly Line[]): number {
  const q = quadOf(line, i, j, 0);
  const cx = (q[0]! + q[4]!) / 2;
  const cy = (q[1]! + q[5]!) / 2;
  const m = frame.viewTransform;
  const vx = (m[0]! * cx + m[2]! * cy + m[4]!) / frame.width;
  const vy = (m[1]! * cx + m[3]! * cy + m[5]!) / frame.height;
  const right = Math.max(0, (vx - 0.6) / 0.4);
  const bottom = Math.max(0, (vy - 0.6) / 0.4);
  let score = line.h * (1 + 2 * right + bottom);
  if (str.trim().length === j - i) score *= 1.5; // the number stands alone on its line
  if (TITLE_LABEL.test(str.slice(0, i))) score *= 2.5; // "SHEET NO. A-101" on one line
  else if (labels.some((l) => l !== line && near(l, cx, cy, Math.max(line.h, l.h) * 8))) score *= 2;
  return score;
}

function near(l: Line, x: number, y: number, r: number) {
  const nx = -l.uy;
  const ny = l.ux;
  const a = x * l.ux + y * l.uy;
  const b = x * nx + y * ny;
  const a0 = l.starts[0]!;
  const a1 = l.ends[l.ends.length - 1]!;
  const da = a < a0 ? a0 - a : a > a1 ? a - a1 : 0;
  return Math.hypot(da, b - l.base) < r;
}

// ── sheet index ──────────────────────────────────────────────────────────────
/** "A-101" ≡ "A101" ≡ "a 101"; dots stay significant (A1.01 ≠ A101). */
export const sheetKey = (s: string) => upper(s).replace(/[\s\-‐‑–—_]/g, "");

export interface SheetHints {
  /** PDF page labels (/PageLabels), if the file has them. */
  pageLabels?: readonly (string | null)[] | null;
  /** Bookmarks that point at a page, e.g. { title: "A-101 Ground Floor Plan", page: 2 }. */
  outline?: readonly { title: string; page: number }[];
}

export interface IndexedSheet {
  number: string;
  title?: string;
  source: "titleblock" | "outline" | "label" | "manual";
}

const LEADING_SN = new RegExp(String.raw`^\s*(?<sheet>${SN})${END}[\s\-–—:._]*(?<title>.*)$`);

/**
 * One sheet number per page. Priority: bookmarks ("A-101 Floor Plan") >
 * page labels > the title-block guess. A number claimed by two pages goes to
 * the higher-scoring one; the other falls back to its next candidate.
 */
export function buildSheetIndex(pages: readonly PageRefs[], hints: SheetHints, numPages: number): Map<number, IndexedSheet> {
  const out = new Map<number, IndexedSheet>();
  const taken = new Map<string, number>();
  const claim = (page: number, s: IndexedSheet) => {
    const k = sheetKey(s.number);
    if (!k || taken.has(k) || out.has(page)) return false;
    taken.set(k, page);
    out.set(page, s);
    return true;
  };

  for (const o of hints.outline ?? []) {
    const m = LEADING_SN.exec(upper(o.title));
    if (m?.groups && o.page >= 0 && o.page < numPages) {
      const title = o.title.slice(o.title.length - m.groups.title!.length).trim();
      claim(o.page, { number: m.groups.sheet!, title: title || undefined, source: "outline" });
    }
  }
  hints.pageLabels?.forEach((label, page) => {
    if (!label) return;
    const m = LEADING_SN.exec(upper(label));
    if (m?.groups && !m.groups.title) claim(page, { number: m.groups.sheet!, source: "label" });
  });

  // Title blocks: strongest claims first, so a sheet number that also appears
  // large on a drawing list goes to the page whose title block it's really in.
  const bids: { page: number; sheet: string; score: number; rank: number }[] = [];
  for (const p of pages) p.candidates.forEach((c, rank) => bids.push({ page: p.page, sheet: c.sheet, score: c.score, rank }));
  bids.sort((a, b) => b.score - a.score || a.rank - b.rank);
  for (const b of bids) claim(b.page, { number: b.sheet, source: "titleblock" });
  return out;
}

// ── resolution ───────────────────────────────────────────────────────────────
export interface ResolvedLink {
  page: number;
  target: { page: number; sheet: string; detail?: string };
  text: string;
  quad: number[];
  kind: RefKind;
}

export interface ResolveResult {
  links: ResolvedLink[];
  unresolved: number;
  selfRefs: number;
}

/**
 * Turn raw references into links. A reference becomes a link only if its
 * sheet exists in the index (that's what keeps room tags and grid labels
 * out) and it doesn't point at its own page (the title block).
 */
export function resolveRefs(pages: readonly PageRefs[], index: ReadonlyMap<number, IndexedSheet>, numPages: number): ResolveResult {
  const byKey = new Map<string, number>();
  const byNum = new Map<number, number>();
  for (const [page, s] of index) {
    const k = sheetKey(s.number);
    byKey.set(k, page);
    if (/^\d+$/.test(k)) byNum.set(Number(k), page);
  }
  const links: ResolvedLink[] = [];
  let unresolved = 0;
  let selfRefs = 0;
  for (const p of pages) {
    for (const r of p.refs) {
      let target: number | undefined;
      let sheet = r.sheet ?? "";
      if (r.sheet) target = byKey.get(sheetKey(r.sheet));
      else if (r.num !== undefined) {
        // "SEE SHEET 03": a numeric sheet number if the set has them, otherwise the 3rd page.
        target = r.isPage ? undefined : byNum.get(r.num);
        if (target === undefined && (r.isPage || byNum.size === 0) && r.num >= 1 && r.num <= numPages) target = r.num - 1;
        sheet = index.get(target ?? -1)?.number ?? String(r.num);
      }
      if (target === undefined) {
        if (r.kind !== "bare") unresolved++; // bare look-alikes that aren't sheets are expected noise
        continue;
      }
      if (target === p.page) {
        selfRefs++;
        continue;
      }
      links.push({ page: p.page, target: { page: target, sheet, ...(r.detail ? { detail: r.detail } : {}) }, text: r.text, quad: r.quad, kind: r.kind });
    }
  }
  return { links, unresolved, selfRefs };
}
