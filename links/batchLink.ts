import { newId, type DocStore } from "../viewer/model/store";
import { HYPERLINK_STYLE } from "../viewer/model/presets";
import type { HyperlinkMarkup, SheetInfo } from "../viewer/model/types";
import type { PdfDocumentHandle } from "../viewer/pdf/engine";
import { LinkWorkerClient } from "./linkClient";
import { buildSheetIndex, resolveRefs, type PageRefs } from "./sheetRefs";

export interface BatchLinkOptions {
  /** Pages to create links on. The sheet index always covers the whole set. */
  pages: readonly number[];
  requestedBy: string;
  signal?: AbortSignal;
  onProgress?(done: number, total: number): void;
}

export interface BatchLinkReport {
  added: number;
  duplicates: number;
  unresolved: number;
  sheets: number;
  scanned: number;
  ms: number;
  runId: string;
}

/** Parsed pages are cached per open document: re-running on another page is instant. */
const cache = new WeakMap<PdfDocumentHandle, Map<number, PageRefs>>();
const CONCURRENCY = 4;

/**
 * Batch Link:
 *   1. text of each page (pdf.js worker) → parse (link worker), 4 pages in flight
 *   2. sheet index for the whole set → shared through Yjs (a teammate's run
 *      means you don't have to scan again; hand-corrected numbers are kept)
 *   3. resolve references on the requested pages → hyperlink markups,
 *      inserted in ONE transaction (one update for peers, one Ctrl+Z)
 */
export async function batchLink(pdf: PdfDocumentHandle, doc: DocStore, opts: BatchLinkOptions): Promise<BatchLinkReport> {
  const t0 = performance.now();
  const parsed = cache.get(pdf) ?? new Map<number, PageRefs>();
  cache.set(pdf, parsed);

  // If the shared index already names every page, only the target pages need text.
  const known = doc.sheetIndex();
  const indexComplete = known.size > 0 && Array.from({ length: pdf.numPages }, (_, i) => i).every((i) => known.has(i));
  const need = (indexComplete ? [...opts.pages] : Array.from({ length: pdf.numPages }, (_, i) => i)).filter((p) => !parsed.has(p));

  const client = new LinkWorkerClient();
  let done = 0;
  let scanned = 0;
  opts.onProgress?.(0, need.length);
  try {
    let next = 0;
    const lane = async () => {
      while (next < need.length) {
        if (opts.signal?.aborted) throw new DOMException("Batch Link cancelled", "AbortError");
        const index = need[next++]!;
        const page = await pdf.getPage(index);
        const text = await page.getText();
        const refs = await client.parse(index, text, { viewTransform: [...page.viewTransform], width: page.width, height: page.height });
        parsed.set(index, refs);
        scanned++;
        opts.onProgress?.(++done, need.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, need.length) }, lane));
  } finally {
    client.dispose();
  }
  if (opts.signal?.aborted) throw new DOMException("Batch Link cancelled", "AbortError");

  // Sheet index: generated entries refresh, manual ones stay.
  if (!indexComplete) {
    const hints = await pdf.getSheetHints();
    const generated = buildSheetIndex([...parsed.values()], hints, pdf.numPages);
    doc.mergeSheetIndex(generated as ReadonlyMap<number, SheetInfo>);
  }
  const index = doc.sheetIndex();

  const pages = opts.pages.map((p) => parsed.get(p)).filter((p): p is PageRefs => !!p);
  const { links, unresolved } = resolveRefs(pages, index, pdf.numPages);

  // Skip links that already exist (same target, overlapping the same text).
  const runId = newId();
  const now = Date.now();
  const out: HyperlinkMarkup[] = [];
  let duplicates = 0;
  const existing = new Map<number, HyperlinkMarkup[]>();
  for (const l of links) {
    const onPage = existing.get(l.page) ?? existing.set(l.page, doc.linksOnPage(l.page)).get(l.page)!;
    const quad = [0, 1, 2, 3].map((k) => ({ x: l.quad[k * 2]!, y: l.quad[k * 2 + 1]! }));
    const c = centre(quad);
    if (onPage.some((m) => m.target.page === l.target.page && inQuad(m.quad, c))) {
      duplicates++;
      continue;
    }
    const m: HyperlinkMarkup = {
      id: newId(),
      type: "hyperlink",
      page: l.page,
      author: opts.requestedBy,
      createdAt: now,
      style: HYPERLINK_STYLE,
      subject: "Hyperlink",
      quad,
      target: l.target,
      text: l.text,
      origin: { kind: "auto-link", engine: `batch-link:${l.kind}`, runId, requestedBy: opts.requestedBy },
    };
    out.push(m);
    onPage.push(m);
  }
  doc.addMarkups(out);
  return { added: out.length, duplicates, unresolved, sheets: index.size, scanned, ms: Math.round(performance.now() - t0), runId };
}

const centre = (q: { x: number; y: number }[]) => ({ x: q.reduce((s, p) => s + p.x, 0) / q.length, y: q.reduce((s, p) => s + p.y, 0) / q.length });

function inQuad(q: readonly { x: number; y: number }[], p: { x: number; y: number }) {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const a = q[i]!;
    const b = q[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
