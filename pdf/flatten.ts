/**
 * Flatten & Export: bake markups into a copy of the original PDF with pdf-lib.
 *
 * Pure (no DOM), so it runs in the export Web Worker and in Node tests.
 *
 *  - Markups become real vector content appended to each page's content
 *    stream, in PDF user space — exactly where they sit in the viewer, because
 *    that's the space we store them in. The original content is wrapped in
 *    q…Q first so an unbalanced graphics state in the source can't shift them.
 *  - Measurement labels are baked as text (Helvetica), upright relative to
 *    the page's /Rotate so they read correctly in any PDF viewer.
 *  - Markups whose status is Rejected or Void are left out.
 *  - Hyperlinks become native /Link annotations with a /Dest to the target
 *    page, so the exported set stays clickable in Acrobat, Bluebeam, browsers.
 */
import {
  PDFArray,
  PDFContentStream,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  popGraphicsState,
  pushGraphicsState,
  type PDFFont,
  type PDFPage,
  type PDFRef,
} from "pdf-lib";
import type { Point } from "../viewer/geometry";
import { isExported, type Calibration, type HyperlinkMarkup, type Markup } from "../viewer/model/types";
import { MarkupPainter, type PaintResources } from "./painter";

export interface FlattenOptions {
  /** Write hyperlinks as clickable PDF links. */
  links: boolean;
  /** Bake measurement labels (lengths / areas) as text. */
  labels: boolean;
  /** Drop pages that have no exported markups (links to dropped pages are removed too). */
  onlyMarkedPages: boolean;
}

export interface FlattenPage {
  page: number;
  markups: readonly Markup[];
  calibration?: Calibration;
}

export interface FlattenStats {
  flattened: number;
  skippedByStatus: number;
  links: number;
  pages: number;
}

export const shouldExport = isExported;

export async function flattenPdf(
  bytes: Uint8Array | ArrayBuffer,
  pages: readonly FlattenPage[],
  options: FlattenOptions,
): Promise<{ bytes: Uint8Array; stats: FlattenStats }> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const all = pdf.getPages();
  const stats: FlattenStats = { flattened: 0, skippedByStatus: 0, links: 0, pages: all.length };
  const marked = new Set<number>();
  const pendingLinks: { page: PDFPage; link: HyperlinkMarkup }[] = [];

  for (const { page: index, markups, calibration } of pages) {
    const page = all[index];
    if (!page) continue;
    const drawn: Markup[] = [];
    for (const m of markups) {
      if (m.type === "hyperlink") {
        if (options.links) pendingLinks.push({ page, link: m });
        continue;
      }
      if (!shouldExport(m)) {
        stats.skippedByStatus++;
        continue;
      }
      drawn.push(m);
    }
    if (!drawn.length) continue;
    marked.add(index);
    const painter = new MarkupPainter(pageResources(pdf, page, font), font, page.getRotation().angle);
    for (const m of drawn) painter.markup(m, options.labels ? calibration : undefined);
    appendToPage(pdf, page, painter);
    stats.flattened += drawn.length;
  }

  // Pages to keep (before links, so links never point at a removed page).
  const keep = options.onlyMarkedPages ? marked : null;
  for (const { page, link } of pendingLinks) {
    const from = all.indexOf(page);
    const target = all[link.target.page];
    if (!target || (keep && (!keep.has(from) || !keep.has(link.target.page)))) continue;
    addLink(pdf, page, link, target.ref);
    stats.links++;
  }
  if (keep) {
    for (let i = all.length - 1; i >= 0; i--) if (!keep.has(i)) pdf.removePage(i);
    stats.pages = keep.size;
  }
  pdf.setModificationDate(new Date());
  const out = await pdf.save({ useObjectStreams: true });
  return { bytes: out, stats };
}

// ── links ────────────────────────────────────────────────────────────────────
export function addLink(pdf: PDFDocument, page: PDFPage, m: HyperlinkMarkup, target: PDFRef) {
  const q = m.quad;
  const xs = q.map((p) => p.x);
  const ys = q.map((p) => p.y);
  const [sb, eb, et, st] = q as [Point, Point, Point, Point];
  const annot = pdf.context.obj({
    Type: "Annot",
    Subtype: "Link",
    Rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    // Acrobat order: upper-left, upper-right, lower-left, lower-right (in text direction).
    QuadPoints: [st.x, st.y, et.x, et.y, sb.x, sb.y, eb.x, eb.y],
    Border: [0, 0, 0],
    H: "I",
    Dest: [target, PDFName.of("Fit")],
    Contents: PDFString.of(`Go to ${m.target.detail ? `detail ${m.target.detail} on ` : ""}${m.target.sheet}`.replace(/[()\\]/g, "")),
  });
  page.node.addAnnot(pdf.context.register(annot));
}

// ── baking into page content ─────────────────────────────────────────────────
/** Graphics states and the font registered on the page's own resources. */
export function pageResources(pdf: PDFDocument, page: PDFPage, font: PDFFont | null): PaintResources {
  const gs = new Map<string, PDFName>();
  let fontKey: PDFName | null = null;
  return {
    gs(CA, ca, blend) {
      const key = `${CA.toFixed(3)}|${ca.toFixed(3)}|${blend ?? ""}`;
      let name = gs.get(key);
      if (!name) {
        const dict = pdf.context.obj({ Type: "ExtGState", CA: PDFNumber.of(+CA.toFixed(3)), ca: PDFNumber.of(+ca.toFixed(3)), ...(blend ? { BM: blend } : {}) });
        name = page.node.newExtGState("AecoGS", pdf.context.register(dict));
        gs.set(key, name);
      }
      return name;
    },
    font() {
      if (!font) return null;
      return (fontKey ??= page.node.newFontDictionary("AecoF", font.ref));
    },
  };
}

/** Append the painter's stream after the page's own content, which gets wrapped in q … Q. */
function appendToPage(pdf: PDFDocument, page: PDFPage, painter: MarkupPainter) {
  if (!painter.ops.length) return;
  const ctx = pdf.context;
  const start = ctx.register(PDFContentStream.of(ctx.obj({}), [pushGraphicsState()]));
  const ours = ctx.register(PDFContentStream.of(ctx.obj({}), [popGraphicsState(), ...painter.ops]));
  page.node.addContentStream(ours); // normalises /Contents to an array
  const contents = page.node.Contents();
  if (contents instanceof PDFArray) contents.insert(0, start);
  painter.ops = [];
}
