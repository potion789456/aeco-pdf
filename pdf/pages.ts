/**
 * Page management (rotate, delete, insert blank, insert from another PDF,
 * move) on the working copy of the PDF, with pdf-lib. Operates in place, so
 * bookmarks, form fields and page labels of untouched pages survive.
 *
 * `simulatePages` is the pure mirror the app uses to move markups along with
 * their pages (new index → where the page came from).
 */
import { PDFDocument, degrees } from "pdf-lib";
import { readAnnotations, type ImportResult } from "./annots";

export type PageOp =
  | { op: "rotate"; page: number; delta: 90 | -90 | 180 }
  | { op: "delete"; page: number }
  | { op: "insertBlank"; at: number; width: number; height: number }
  | { op: "insertPdf"; at: number; source: number }
  | { op: "move"; from: number; to: number };

export type PageOrigin = { kind: "base"; index: number } | { kind: "blank" } | { kind: "source"; source: number; index: number };

export function simulatePages(numPages: number, ops: readonly PageOp[], sourcePages: readonly number[]): PageOrigin[] {
  let pages: PageOrigin[] = Array.from({ length: numPages }, (_, index) => ({ kind: "base", index }));
  for (const o of ops) {
    switch (o.op) {
      case "rotate":
        break;
      case "delete":
        pages.splice(o.page, 1);
        break;
      case "insertBlank":
        pages.splice(clamp(o.at, pages.length), 0, { kind: "blank" });
        break;
      case "insertPdf":
        pages.splice(clamp(o.at, pages.length), 0, ...Array.from({ length: sourcePages[o.source] ?? 0 }, (_, index) => ({ kind: "source" as const, source: o.source, index })));
        break;
      case "move": {
        const [p] = pages.splice(o.from, 1);
        if (p) pages.splice(clamp(o.to, pages.length), 0, p);
        break;
      }
    }
    pages = [...pages];
  }
  return pages;
}

const clamp = (i: number, n: number) => Math.max(0, Math.min(n, i));

export interface PageOpsResult {
  bytes: Uint8Array;
  /** Editable markups found in each inserted PDF (pages numbered within that PDF). */
  sources: ImportResult[];
  sourcePages: number[];
}

export async function applyPageOps(base: Uint8Array | ArrayBuffer, ops: readonly PageOp[], sources: readonly (Uint8Array | ArrayBuffer)[]): Promise<PageOpsResult> {
  const pdf = await PDFDocument.load(base, { updateMetadata: false });
  // Inserted PDFs: lift their annotations into markups first (same as opening them).
  const imported: ImportResult[] = [];
  const srcDocs: PDFDocument[] = [];
  for (const s of sources) {
    const r = await readAnnotations(s);
    imported.push(r);
    srcDocs.push(await PDFDocument.load(r.base ?? s, { updateMetadata: false }));
  }
  for (const o of ops) {
    switch (o.op) {
      case "rotate": {
        const p = pdf.getPage(o.page);
        p.setRotation(degrees((((p.getRotation().angle + o.delta) % 360) + 360) % 360));
        break;
      }
      case "delete":
        pdf.removePage(o.page);
        break;
      case "insertBlank":
        pdf.insertPage(clamp(o.at, pdf.getPageCount()), [o.width, o.height]);
        break;
      case "insertPdf": {
        const src = srcDocs[o.source];
        if (!src) break;
        const copied = await pdf.copyPages(src, src.getPageIndices());
        copied.forEach((p, i) => pdf.insertPage(clamp(o.at, pdf.getPageCount()) + i, p));
        break;
      }
      case "move": {
        const p = pdf.getPage(o.from);
        pdf.removePage(o.from);
        pdf.insertPage(clamp(o.to, pdf.getPageCount()), p);
        break;
      }
    }
  }
  return { bytes: await pdf.save({ useObjectStreams: true }), sources: imported, sourcePages: srcDocs.map((d) => d.getPageCount()) };
}
