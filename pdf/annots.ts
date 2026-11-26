/**
 * Real PDF annotations — what makes Save work like Acrobat / Bluebeam.
 *
 *  SAVE   markups → native annotations (Square, Circle, Line, PolyLine, Polygon,
 *         Ink, Highlight/StrikeOut/Underline, FreeText, Text, Link), each with
 *         an appearance stream (/AP) drawn by the same painter as Flatten, so
 *         every PDF viewer shows them exactly as we do — and they stay editable
 *         in Acrobat, Bluebeam, Edge, Preview…
 *         Comments become reply notes (/IRT); status changes become review-state
 *         replies (/State), which is how Acrobat records "Accepted"/"Rejected".
 *         Everything Acrobat has no field for (status history, preset, label,
 *         custom columns) rides along in a private /AECO key, so nothing is
 *         lost when the file comes back to us.
 *  OPEN   the reverse: annotations we can edit are turned into markups and
 *         removed from the working copy of the PDF (otherwise pdf.js would
 *         draw them underneath ours). Anything else — form fields, stamps,
 *         attachments, ordinary links — is left exactly as it was.
 *
 * Pure (no DOM) — runs in the PDF worker and in Node tests.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  StandardFonts,
  type PDFFont,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";
import { boundsOf, type Point } from "../viewer/geometry";
import { markupBounds } from "../viewer/model/markupGeometry";
import { DEFAULT_STYLES, HYPERLINK_STYLE } from "../viewer/model/presets";
import {
  NOTE_SIZE,
  type Calibration,
  type CustomColumn,
  type Markup,
  type MarkupComment,
  type MarkupStatus,
  type MarkupStyle,
  type SheetInfo,
  type StatusEvent,
} from "../viewer/model/types";
import { MarkupPainter, rgbOf, type PaintResources } from "./painter";

export interface DocData {
  calibrations: Record<string, Calibration>;
  sheets: Record<string, SheetInfo>;
  columns: CustomColumn[];
}

export interface SavePayload extends DocData {
  markups: Markup[];
  comments: MarkupComment[];
}

export interface ImportResult {
  /** The PDF without the annotations that became markups (null = nothing was taken out). */
  base: Uint8Array | null;
  markups: Markup[];
  comments: MarkupComment[];
  data: DocData | null;
}

const DOC_KEY = "AECOData";
const ANNOT_KEY = "AECO";
const FORMAT = 1;

/** Subtypes we turn into editable markups. Links only when we wrote them. */
const MANAGED = new Set(["Square", "Circle", "Line", "PolyLine", "Polygon", "Ink", "Highlight", "StrikeOut", "Underline", "Squiggly", "FreeText", "Text"]);
export const EDITABLE_SUBTYPES = MANAGED;

const STATE_NAME: Record<MarkupStatus, string> = { none: "None", accepted: "Accepted", rejected: "Rejected", completed: "Completed", void: "Cancelled" };
const STATE_FROM: Record<string, MarkupStatus> = { None: "none", Accepted: "accepted", Rejected: "rejected", Completed: "completed", Cancelled: "void" };

// ════════════════════════════════════════════════════════════════════════════
// SAVE
// ════════════════════════════════════════════════════════════════════════════
export async function writeAnnotations(base: Uint8Array | ArrayBuffer, payload: SavePayload, opts: { keepPages?: number[] } = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(base, { updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  const byMarkup = new Map<string, MarkupComment[]>();
  for (const c of payload.comments) (byMarkup.get(c.markupId) ?? byMarkup.set(c.markupId, []).get(c.markupId)!).push(c);

  for (const m of payload.markups) {
    const page = pages[m.page];
    if (!page) continue;
    const ref = m.type === "hyperlink" ? writeLink(pdf, page, pages, m) : writeAnnot(pdf, page, font, m, payload.calibrations[String(m.page)]);
    if (!ref) continue;
    for (const c of byMarkup.get(m.id) ?? []) writeReply(pdf, page, ref, m, { kind: "comment", c });
    for (const ev of m.type === "hyperlink" ? [] : (m.history ?? [])) writeReply(pdf, page, ref, m, { kind: "state", ev });
  }

  const data: DocData = { calibrations: payload.calibrations, sheets: payload.sheets, columns: payload.columns };
  const info = infoDict(pdf);
  if (Object.keys(data.calibrations).length || Object.keys(data.sheets).length || data.columns.length)
    info.set(PDFName.of(DOC_KEY), PDFHexString.fromText(JSON.stringify({ v: FORMAT, ...data })));
  else info.delete(PDFName.of(DOC_KEY));

  if (opts.keepPages) {
    const keep = new Set(opts.keepPages);
    for (let i = pages.length - 1; i >= 0; i--) if (!keep.has(i)) pdf.removePage(i);
  }
  pdf.setModificationDate(new Date());
  return pdf.save({ useObjectStreams: true });
}

function infoDict(pdf: PDFDocument): PDFDict {
  const ref = pdf.context.trailerInfo.Info;
  let info = ref ? pdf.context.lookup(ref) : undefined;
  if (!(info instanceof PDFDict)) {
    info = pdf.context.obj({});
    pdf.context.trailerInfo.Info = pdf.context.register(info as PDFDict);
  }
  return info as PDFDict;
}

const text = (s: string) => PDFHexString.fromText(s);
const date = (t: number) => PDFString.fromDate(new Date(t));
const rgb = (hex: string) => rgbOf(hex).map((v) => +v.toFixed(4));
const flat = (pts: readonly Point[]) => pts.flatMap((p) => [+p.x.toFixed(3), +p.y.toFixed(3)]);

/** Everything about a markup that PDF has no field for. Geometry is native; the /M stamp tells us if someone moved it since. */
function privateData(m: Markup, mStamp: string) {
  const { id: _id, page: _page, ...rest } = m;
  return JSON.stringify({ v: FORMAT, m: mStamp, markup: rest });
}

function annotRect(m: Markup): number[] {
  const b = markupBounds(m);
  const pad = m.style.width / 2 + (m.type === "line" || (m.type === "polyline" && m.style.arrow) ? Math.max(6, m.style.width * 3.5) : 1);
  return [b.minX - pad, b.minY - pad, b.maxX + pad, b.maxY + pad].map((v) => +v.toFixed(3));
}

function borderStyle(s: MarkupStyle) {
  const w = +s.width.toFixed(3);
  if (s.dash === "dashed") return { W: w, S: "D", D: [+(Math.max(w, 0.5) * 4).toFixed(2), +(Math.max(w, 0.5) * 2.5).toFixed(2)] };
  if (s.dash === "dotted") return { W: w, S: "D", D: [0.01, +(Math.max(w, 0.5) * 2.2).toFixed(2)] };
  return { W: w, S: "S" };
}

/** Resources of one appearance stream (a form XObject has its own dictionary). */
function formResources(pdf: PDFDocument, font: PDFFont) {
  const gsDict = pdf.context.obj({});
  let usedFont = false;
  let n = 0;
  const seen = new Map<string, PDFName>();
  const res: PaintResources = {
    gs(CA, ca, blend) {
      const key = `${CA.toFixed(3)}|${ca.toFixed(3)}|${blend ?? ""}`;
      let name = seen.get(key);
      if (!name) {
        name = PDFName.of(`GS${n++}`);
        gsDict.set(name, pdf.context.obj({ Type: "ExtGState", CA: +CA.toFixed(3), ca: +ca.toFixed(3), ...(blend ? { BM: blend } : {}) }));
        seen.set(key, name);
      }
      return name;
    },
    font() {
      usedFont = true;
      return PDFName.of("Helv");
    },
  };
  const dict = () => {
    const d = pdf.context.obj({ ExtGState: gsDict });
    if (usedFont) d.set(PDFName.of("Font"), pdf.context.obj({ Helv: font.ref }));
    return d;
  };
  return { res, dict };
}

function writeAnnot(pdf: PDFDocument, page: PDFPage, font: PDFFont, m: Exclude<Markup, { type: "hyperlink" }>, cal: Calibration | undefined): PDFRef {
  const s = m.style;
  const rect = annotRect(m);
  const now = Date.now();
  const mStamp = date(now);

  // Appearance: the exact drawing, in page space (BBox = Rect, identity matrix).
  const { res, dict } = formResources(pdf, font);
  const painter = new MarkupPainter(res, font, page.getRotation().angle);
  painter.markup(m, cal);
  const ap = pdf.context.register(pdf.context.formXObject(painter.ops, { BBox: rect, Resources: dict() }));

  const d: Record<string, unknown> = {
    Type: "Annot",
    Rect: rect,
    P: page.ref,
    NM: text(m.id),
    T: text(m.author),
    Subj: text(m.subject ?? defaultSubject(m)),
    M: mStamp,
    CreationDate: date(m.createdAt),
    F: 4,
    C: rgb(s.stroke),
    CA: +s.opacity.toFixed(3),
    BS: borderStyle(s),
    AP: { N: ap },
  };
  const contents = "content" in m && m.content ? m.content : (m.label ?? "");
  if (contents) d.Contents = text(contents);
  const fillIC = s.fill ? rgb(s.fill) : undefined;

  switch (m.type) {
    case "rect":
      Object.assign(d, { Subtype: "Square", ...(fillIC ? { IC: fillIC } : {}) });
      break;
    case "cloud":
      Object.assign(d, { Subtype: "Square", BE: { S: "C", I: 1 }, ...(fillIC ? { IC: fillIC } : {}) });
      break;
    case "ellipse":
      Object.assign(d, { Subtype: "Circle", ...(fillIC ? { IC: fillIC } : {}) });
      break;
    case "polyline":
      Object.assign(d, {
        Subtype: m.closed ? "Polygon" : "PolyLine",
        Vertices: flat(m.points),
        ...(m.closed && fillIC ? { IC: fillIC } : {}),
        ...(!m.closed && s.arrow ? { LE: ["None", "ClosedArrow"], IC: rgb(s.stroke) } : {}),
      });
      break;
    case "line":
      Object.assign(d, { Subtype: "Line", L: flat([m.a, m.b]), LE: [s.arrowStart ? "ClosedArrow" : "None", s.arrow ? "ClosedArrow" : "None"], IC: rgb(s.stroke) });
      break;
    case "length":
      Object.assign(d, { Subtype: "Line", IT: "LineDimension", L: flat([m.a, m.b]), LE: ["Butt", "Butt"] });
      break;
    case "ink":
      Object.assign(d, { Subtype: "Ink", InkList: m.paths.map((p) => flat(p)) });
      break;
    case "highlight": {
      const sub = m.variant === "highlight" ? "Highlight" : m.variant === "strikeout" ? "StrikeOut" : "Underline";
      // QuadPoints order (Acrobat): upper-left, upper-right, lower-left, lower-right.
      const qp = m.quads.flatMap((q) => flat([q[3]!, q[2]!, q[0]!, q[1]!]));
      Object.assign(d, { Subtype: sub, QuadPoints: qp });
      break;
    }
    case "text": {
      const [r, g, b] = rgb(s.stroke);
      Object.assign(d, {
        Subtype: "FreeText",
        Contents: text(m.content),
        DA: PDFString.of(`/Helv ${s.fontSize ?? 12} Tf ${r} ${g} ${b} rg`),
        ...(fillIC ? { IC: fillIC } : {}),
      });
      break;
    }
    case "note":
      Object.assign(d, { Subtype: "Text", Name: "Comment", Open: false, Rect: [m.x, m.y, m.x + NOTE_SIZE, m.y + NOTE_SIZE].map((v) => +v.toFixed(3)) });
      break;
  }
  const obj = pdf.context.obj(d as never) as unknown as PDFDict;
  obj.set(PDFName.of(ANNOT_KEY), text(privateData(m, mStamp.asString())));
  const ref = pdf.context.register(obj);
  page.node.addAnnot(ref);
  return ref;
}

function writeLink(pdf: PDFDocument, page: PDFPage, pages: PDFPage[], m: Extract<Markup, { type: "hyperlink" }>): PDFRef | null {
  const target = pages[m.target.page];
  if (!target) return null;
  const b = boundsOf(m.quad);
  const [sb, eb, et, st] = m.quad as [Point, Point, Point, Point];
  const mStamp = date(Date.now());
  const obj = pdf.context.obj({
    Type: "Annot",
    Subtype: "Link",
    Rect: [b.minX, b.minY, b.maxX, b.maxY],
    QuadPoints: flat([st, et, sb, eb]),
    Border: [0, 0, 0],
    H: "I",
    NM: text(m.id),
    M: mStamp,
    Dest: [target.ref, PDFName.of("Fit")],
  }) as unknown as PDFDict;
  obj.set(PDFName.of(ANNOT_KEY), text(privateData(m, mStamp.asString())));
  const ref = pdf.context.register(obj);
  page.node.addAnnot(ref);
  return ref;
}

type Reply = { kind: "comment"; c: MarkupComment } | { kind: "state"; ev: StatusEvent };

/** Reply notes threaded under a markup: comments, and Acrobat review states for status changes. */
function writeReply(pdf: PDFDocument, page: PDFPage, parent: PDFRef, m: Markup, r: Reply) {
  const rect = annotRect(m);
  const at = r.kind === "comment" ? r.c.at : r.ev.at;
  const obj = pdf.context.obj({
    Type: "Annot",
    Subtype: "Text",
    Rect: rect,
    P: page.ref,
    IRT: parent,
    F: 30, // hidden on the page; listed in the comment thread
    Open: false,
    Name: "Comment",
    NM: text(r.kind === "comment" ? r.c.id : r.ev.id),
    T: text(r.kind === "comment" ? r.c.author : r.ev.by),
    M: date(at),
    CreationDate: date(at),
    Contents: text(r.kind === "comment" ? r.c.text : `${STATE_NAME[r.ev.to]} set by ${r.ev.by}`),
    ...(r.kind === "state" ? { State: STATE_NAME[r.ev.to], StateModel: "Review" } : {}),
  }) as unknown as PDFDict;
  // Marks replies we wrote, so re-opening doesn't double the history kept in the parent's /AECO.
  obj.set(PDFName.of(ANNOT_KEY), text(JSON.stringify({ v: FORMAT, reply: r.kind })));
  page.node.addAnnot(pdf.context.register(obj));
}

function defaultSubject(m: Markup): string {
  switch (m.type) {
    case "rect":
      return "Rectangle";
    case "cloud":
      return "Cloud";
    case "ellipse":
      return "Ellipse";
    case "polyline":
      return m.closed ? "Polygon" : "Polyline";
    case "line":
      return m.style.arrow || m.style.arrowStart ? "Arrow" : "Line";
    case "length":
      return "Length Measurement";
    case "ink":
      return "Pen";
    case "highlight":
      return m.variant === "highlight" ? "Highlight" : m.variant === "strikeout" ? "Strikethrough" : "Underline";
    case "text":
      return "Text Box";
    case "note":
      return "Sticky Note";
    case "hyperlink":
      return "Link";
  }
}

// ════════════════════════════════════════════════════════════════════════════
// OPEN
// ════════════════════════════════════════════════════════════════════════════
export async function readAnnotations(bytes: Uint8Array | ArrayBuffer): Promise<ImportResult> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  if (pdf.isEncrypted) return { base: null, markups: [], comments: [], data: null };
  const ctx = pdf.context;
  const pages = pdf.getPages();
  const pageIndex = new Map(pages.map((p, i) => [p.ref.toString(), i]));
  const markups: Markup[] = [];
  const comments: MarkupComment[] = [];
  const usedIds = new Set<string>();
  let changed = false;

  // Pass 1: annotations → markups. Remember which annotation became which markup (for replies).
  const refToMarkup = new Map<string, Markup & { _hasPrivate: boolean }>();
  const toRemove = new Map<number, Set<string>>(); // page → annot refs (as strings)
  const replies: { page: number; dict: PDFDict; ref: string }[] = [];

  pages.forEach((page, pi) => {
    const annots = page.node.Annots();
    if (!annots) return;
    for (const raw of annots.asArray()) {
      const dict = raw instanceof PDFRef ? ctx.lookup(raw) : raw;
      if (!(dict instanceof PDFDict)) continue;
      const key = raw.toString();
      const sub = nameOf(dict, "Subtype");
      if (!sub) continue;
      const irt = dict.get(PDFName.of("IRT"));
      if (irt && sub === "Text") {
        replies.push({ page: pi, dict, ref: key });
        continue;
      }
      const priv = privateOf(dict);
      const isOurLink = sub === "Link" && priv?.markup;
      if (!MANAGED.has(sub) && !isOurLink) continue;
      const m = toMarkup(dict, sub, pi, priv, pages, pageIndex);
      if (!m) continue;
      if (usedIds.has(m.id)) m.id = crypto.randomUUID();
      usedIds.add(m.id);
      markups.push(m);
      refToMarkup.set(key, { ...m, _hasPrivate: !!priv?.markup });
      (toRemove.get(pi) ?? toRemove.set(pi, new Set()).get(pi)!).add(key);
    }
  });

  // Pass 2: replies to imported markups → comments / status history.
  const byId = new Map(markups.map((m) => [m.id, m]));
  for (const r of replies) {
    const parentKey = r.dict.get(PDFName.of("IRT"))?.toString() ?? "";
    const parent = refToMarkup.get(parentKey);
    if (!parent) continue;
    const target = byId.get(parent.id);
    if (!target) continue;
    const ours = privateOf(r.dict);
    const state = strOf(r.dict, "State") ?? nameOf(r.dict, "State");
    const at = dateOf(r.dict, "M") ?? dateOf(r.dict, "CreationDate") ?? Date.now();
    const by = strOf(r.dict, "T") ?? "Unknown";
    if (state) {
      if (!(ours?.reply && parent._hasPrivate) && target.type !== "hyperlink") {
        const to = STATE_FROM[state] ?? "none";
        const hist = (target.history ??= []);
        hist.push({ id: strOf(r.dict, "NM") ?? crypto.randomUUID(), by, from: hist[hist.length - 1]?.to ?? "none", to, at });
        target.status = to;
      }
    } else {
      comments.push({ id: strOf(r.dict, "NM") ?? crypto.randomUUID(), markupId: target.id, author: by, text: strOf(r.dict, "Contents") ?? "", at });
    }
    (toRemove.get(r.page) ?? toRemove.set(r.page, new Set()).get(r.page)!).add(r.ref);
  }

  // Popups belonging to removed annotations go too.
  pages.forEach((page, pi) => {
    const annots = page.node.Annots();
    const gone = toRemove.get(pi);
    if (!annots || !gone) return;
    for (const raw of annots.asArray()) {
      const dict = raw instanceof PDFRef ? ctx.lookup(raw) : raw;
      if (dict instanceof PDFDict && nameOf(dict, "Subtype") === "Popup") {
        const parent = dict.get(PDFName.of("Parent"))?.toString();
        if (parent && gone.has(parent)) gone.add(raw.toString());
      }
    }
  });

  for (const [pi, gone] of toRemove) {
    const annots = pages[pi]!.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const raw = annots.get(i);
      if (gone.has(raw.toString())) {
        annots.remove(i);
        if (raw instanceof PDFRef) ctx.delete(raw);
        changed = true;
      }
    }
  }

  // Document-level data (calibrations, sheet index, custom columns).
  let data: DocData | null = null;
  const info = ctx.trailerInfo.Info ? ctx.lookup(ctx.trailerInfo.Info) : undefined;
  if (info instanceof PDFDict) {
    const raw = strOf(info, DOC_KEY);
    if (raw) {
      try {
        const j = JSON.parse(raw) as Partial<DocData> & { v?: number };
        data = { calibrations: j.calibrations ?? {}, sheets: j.sheets ?? {}, columns: j.columns ?? [] };
      } catch {
        /* ignore malformed data */
      }
      info.delete(PDFName.of(DOC_KEY));
      changed = true;
    }
  }

  const base = changed ? await pdf.save({ useObjectStreams: true }) : null;
  return { base, markups, comments, data };
}

// ── reading helpers ──────────────────────────────────────────────────────────
function lookup(d: PDFDict, key: string): PDFObject | undefined {
  const v = d.get(PDFName.of(key));
  return v instanceof PDFRef ? d.context.lookup(v) : v;
}
function nameOf(d: PDFDict, key: string): string | undefined {
  const v = lookup(d, key);
  return v instanceof PDFName ? v.decodeText() : undefined;
}
function strOf(d: PDFDict, key: string): string | undefined {
  const v = lookup(d, key);
  return v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : undefined;
}
function numOf(d: PDFDict, key: string): number | undefined {
  const v = lookup(d, key);
  return v instanceof PDFNumber ? v.asNumber() : undefined;
}
function numsOf(v: PDFObject | undefined, ctx: PDFDict["context"]): number[] | undefined {
  const a = v instanceof PDFRef ? ctx.lookup(v) : v;
  if (!(a instanceof PDFArray)) return undefined;
  return a.asArray().map((x) => {
    const y = x instanceof PDFRef ? ctx.lookup(x) : x;
    return y instanceof PDFNumber ? y.asNumber() : 0;
  });
}
function arrOf(d: PDFDict, key: string) {
  return numsOf(d.get(PDFName.of(key)), d.context);
}
function dateOf(d: PDFDict, key: string): number | undefined {
  const s = strOf(d, key);
  if (!s) return undefined;
  const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+\-])?(\d{2})?'?(\d{2})?/.exec(s);
  if (!m) return undefined;
  const [, y, mo = "01", da = "01", h = "00", mi = "00", se = "00", tz, th = "00", tm = "00"] = m;
  let t = Date.UTC(+y!, +mo - 1, +da, +h, +mi, +se);
  if (tz === "+" || tz === "-") t -= (tz === "+" ? 1 : -1) * (+th * 60 + +tm) * 60000;
  return Number.isFinite(t) ? t : undefined;
}
function colorOf(d: PDFDict, key: string): string | null {
  const c = arrOf(d, key);
  if (!c || !c.length) return null;
  let rgbv: number[];
  if (c.length === 1) rgbv = [c[0]!, c[0]!, c[0]!];
  else if (c.length === 4) rgbv = [(1 - c[0]!) * (1 - c[3]!), (1 - c[1]!) * (1 - c[3]!), (1 - c[2]!) * (1 - c[3]!)];
  else rgbv = c.slice(0, 3);
  return "#" + rgbv.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");
}
function privateOf(d: PDFDict): { m?: string; markup?: Record<string, unknown>; reply?: string } | null {
  const raw = strOf(d, ANNOT_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
function pairs(a: number[] | undefined): Point[] {
  const out: Point[] = [];
  if (!a) return out;
  for (let i = 0; i + 1 < a.length; i += 2) out.push({ x: a[i]!, y: a[i + 1]! });
  return out;
}

function styleOf(d: PDFDict, base: MarkupStyle): MarkupStyle {
  const bs = lookup(d, "BS");
  let width = base.width;
  let dash = base.dash ?? "solid";
  if (bs instanceof PDFDict) {
    width = numOf(bs, "W") ?? width;
    if (nameOf(bs, "S") === "D") dash = "dashed";
  } else {
    const border = arrOf(d, "Border");
    if (border && border.length >= 3) width = border[2]!;
  }
  const stroke = colorOf(d, "C") ?? base.stroke;
  const fill = colorOf(d, "IC");
  const opacity = numOf(d, "CA") ?? 1;
  return { ...base, stroke, fill: fill ?? null, fillOpacity: fill ? 1 : base.fillOpacity, width, opacity, dash };
}

/** One annotation → one markup (native geometry; our private data for everything else). */
function toMarkup(
  d: PDFDict,
  sub: string,
  page: number,
  priv: ReturnType<typeof privateOf>,
  pages: PDFPage[],
  pageIndex: Map<string, number>,
): Markup | null {
  const mStamp = strOf(d, "M");
  const saved = priv?.markup as (Partial<Markup> & Record<string, unknown>) | undefined;
  const untouched = !!saved && !!priv?.m && priv.m === (lookup(d, "M") as PDFString | undefined)?.asString?.();
  const rect = arrOf(d, "Rect") ?? [0, 0, 0, 0];
  const [x0, y0, x1, y1] = [Math.min(rect[0]!, rect[2]!), Math.min(rect[1]!, rect[3]!), Math.max(rect[0]!, rect[2]!), Math.max(rect[1]!, rect[3]!)];
  const base = {
    id: strOf(d, "NM") || crypto.randomUUID(),
    page,
    author: strOf(d, "T") ?? "Unknown",
    createdAt: dateOf(d, "CreationDate") ?? dateOf(d, "M") ?? Date.now(),
    subject: strOf(d, "Subj"),
    origin: undefined as Markup["origin"],
  };
  void mStamp;
  // Saved by us and not modified since: our copy is exact (style, geometry, everything).
  if (untouched && saved) return { ...(saved as object), id: base.id, page } as Markup;

  const keep = saved
    ? {
        status: saved.status,
        history: saved.history,
        presetId: saved.presetId,
        label: saved.label,
        fields: saved.fields,
        origin: saved.origin,
        subject: saved.subject ?? base.subject,
      }
    : { origin: { kind: "import" as const, engine: "pdf", runId: "import", requestedBy: base.author } };
  const prior = (saved?.style as MarkupStyle | undefined) ?? undefined;
  const contents = strOf(d, "Contents") ?? "";
  const inset = (w: number) => w / 2;

  switch (sub) {
    case "Square":
    case "Circle": {
      const style = styleOf(d, prior ?? DEFAULT_STYLES.rect);
      const cloudy = lookup(d, "BE") instanceof PDFDict && nameOf(lookup(d, "BE") as PDFDict, "S") === "C";
      const i = inset(style.width);
      const box = { x: x0 + i, y: y0 + i, w: Math.max(0.5, x1 - x0 - 2 * i), h: Math.max(0.5, y1 - y0 - 2 * i) };
      if (sub === "Circle") return { ...base, ...keep, type: "ellipse", style, ...box };
      return { ...base, ...keep, type: cloudy ? "cloud" : "rect", style, ...box, ...(contents && !keep.label ? { label: contents } : {}) };
    }
    case "Line": {
      const l = pairs(arrOf(d, "L"));
      if (l.length < 2) return null;
      const le = lookup(d, "LE");
      const ends = le instanceof PDFArray ? le.asArray().map((v) => (v instanceof PDFName ? v.decodeText() : "None")) : ["None", "None"];
      const isDim = nameOf(d, "IT") === "LineDimension" || !!lookup(d, "Measure") || saved?.type === "length";
      const style = styleOf(d, prior ?? (isDim ? DEFAULT_STYLES.length : DEFAULT_STYLES.line));
      if (isDim) return { ...base, ...keep, type: "length", style, a: l[0]!, b: l[1]! };
      const arrow = (n?: string) => !!n && /Arrow/.test(n);
      return { ...base, ...keep, type: "line", style: { ...style, fill: null, arrowStart: arrow(ends[0]), arrow: arrow(ends[1]) }, a: l[0]!, b: l[1]! };
    }
    case "PolyLine":
    case "Polygon": {
      const pts = pairs(arrOf(d, "Vertices"));
      if (pts.length < 2) return null;
      const style = styleOf(d, prior ?? DEFAULT_STYLES.polyline);
      const le = lookup(d, "LE");
      const arrow = sub === "PolyLine" && le instanceof PDFArray && /Arrow/.test(le.asArray().map(String).join(" "));
      return { ...base, ...keep, type: "polyline", closed: sub === "Polygon", points: pts, style: { ...style, ...(sub === "PolyLine" ? { fill: null, arrow } : {}) } };
    }
    case "Ink": {
      const list = lookup(d, "InkList");
      if (!(list instanceof PDFArray)) return null;
      const paths = list.asArray().map((p) => pairs(numsOf(p, d.context))).filter((p) => p.length);
      if (!paths.length) return null;
      const style = styleOf(d, prior ?? DEFAULT_STYLES.ink);
      return { ...base, ...keep, type: "ink", paths, style: { ...style, fill: null }, ...(saved && (saved as { highlighter?: boolean }).highlighter ? { highlighter: true } : {}) };
    }
    case "Highlight":
    case "StrikeOut":
    case "Underline":
    case "Squiggly": {
      const qp = pairs(arrOf(d, "QuadPoints"));
      const quads: Point[][] = [];
      for (let i = 0; i + 3 < qp.length; i += 4) {
        const [ul, ur, ll, lr] = [qp[i]!, qp[i + 1]!, qp[i + 2]!, qp[i + 3]!];
        quads.push([ll, lr, ur, ul]); // ours: start-bottom, end-bottom, end-top, start-top
      }
      if (!quads.length) quads.push([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
      const variant = sub === "Highlight" ? "highlight" : sub === "StrikeOut" ? "strikeout" : "underline";
      const def = variant === "highlight" ? DEFAULT_STYLES.highlight : { ...DEFAULT_STYLES.highlight, opacity: 1, width: 1 };
      const style = styleOf(d, prior ?? def);
      return {
        ...base,
        ...keep,
        type: "highlight",
        variant,
        quads,
        style: { ...style, fill: null, opacity: numOf(d, "CA") ?? (variant === "highlight" ? DEFAULT_STYLES.highlight.opacity : 1) },
        ...(contents || saved?.content ? { content: (saved?.content as string | undefined) ?? contents } : {}),
      };
    }
    case "FreeText": {
      const da = strOf(d, "DA") ?? "";
      const size = Number(/([\d.]+)\s+Tf/.exec(da)?.[1] ?? 12) || 12;
      const col = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg/.exec(da);
      const textColor = col ? "#" + col.slice(1, 4).map((v) => Math.round(Math.min(1, +v!) * 255).toString(16).padStart(2, "0")).join("") : (prior?.stroke ?? DEFAULT_STYLES.text.stroke);
      const fill = colorOf(d, "IC") ?? null;
      const bs = lookup(d, "BS");
      const width = bs instanceof PDFDict ? (numOf(bs, "W") ?? 0) : 0;
      const style: MarkupStyle = { ...(prior ?? DEFAULT_STYLES.text), stroke: textColor, fill, fillOpacity: fill ? 1 : undefined, width, opacity: numOf(d, "CA") ?? 1, fontSize: size };
      return { ...base, ...keep, type: "text", x: x0, y: y0, w: Math.max(10, x1 - x0), h: Math.max(10, y1 - y0), content: contents, style };
    }
    case "Text": {
      const style = styleOf(d, prior ?? DEFAULT_STYLES.note);
      return { ...base, ...keep, type: "note", x: x0, y: y1 - NOTE_SIZE, content: contents, style: { ...style, fill: style.fill ?? colorOf(d, "C") ?? DEFAULT_STYLES.note.fill } };
    }
    case "Link": {
      const dest = lookup(d, "Dest");
      const target = dest instanceof PDFArray ? pageIndex.get(dest.get(0).toString()) : undefined;
      const savedLink = saved as Partial<Extract<Markup, { type: "hyperlink" }>> | undefined;
      if (target === undefined || !savedLink) return null;
      const qp = pairs(arrOf(d, "QuadPoints"));
      const quad = qp.length >= 4 ? [qp[2]!, qp[3]!, qp[1]!, qp[0]!] : [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
      void pages;
      return {
        ...base,
        ...keep,
        type: "hyperlink",
        style: HYPERLINK_STYLE,
        quad,
        text: savedLink.text ?? "",
        target: { ...(savedLink.target ?? { sheet: String(target + 1) }), page: target },
      };
    }
  }
  return null;
}
