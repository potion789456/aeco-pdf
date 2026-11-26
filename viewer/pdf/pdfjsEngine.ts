// The *legacy* build is deliberate: pdf.js 5.x's modern build relies on
// bleeding-edge JS (e.g. Map.prototype.getOrInsertComputed) that Safari /
// WKWebView (Tauri on macOS) and non-evergreen Chromium lack. The legacy build
// is the same engine with polyfills — the perf difference is negligible next
// to rasterization cost.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { packRuns, type PackedText, type SheetHints, type TextRun } from "../../links/sheetRefs";
import type { Matrix } from "../geometry";
import {
  RenderCancelled,
  type LoadProgress,
  type PdfDocumentHandle,
  type PdfPageHandle,
  type PdfSource,
  type RenderJob,
  type RenderRequest,
} from "./engine";

/** Annotation types the app turns into editable markups (mirrors pdf/annots.ts). */
const EDITABLE = new Set(["Square", "Circle", "Line", "PolyLine", "Polygon", "Ink", "Highlight", "StrikeOut", "Underline", "Squiggly", "FreeText", "Text"]);

// Parsing + operator-list building run in a Web Worker; the main thread only rasterizes.
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// Absolute, so the pdf.js worker (which lives under assets/) resolves it correctly with a relative base.
const ASSETS = new URL(`${import.meta.env.BASE_URL}pdfjs/`, document.baseURI).href;

export async function openPdf(source: PdfSource, onProgress?: LoadProgress): Promise<PdfDocumentHandle> {
  const task = pdfjs.getDocument({
    ...(source.kind === "url" ? { url: source.url } : { data: source.data }),
    // Large-file behaviour: for URLs, only fetch the byte ranges needed for the
    // pages actually viewed instead of downloading the whole 50MB+ set first.
    disableAutoFetch: true,
    rangeChunkSize: 1 << 20,
    // Self-hosted assets (see vite.config.ts).
    cMapUrl: `${ASSETS}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    iccUrl: `${ASSETS}iccs/`,
    wasmUrl: `${ASSETS}wasm/`,
    // We only ever drawImage() the result → allow GPU-backed canvases.
    enableHWA: true,
  });
  if (onProgress) task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => onProgress(loaded, total);
  const doc = await task.promise;
  return new PdfJsDocument(doc, () => task.destroy());
}

class PdfJsDocument implements PdfDocumentHandle {
  private pages = new Map<number, Promise<PdfPageHandle>>();
  constructor(
    private doc: PDFDocumentProxy,
    private destroyTask: () => Promise<void>,
  ) {}

  get numPages() {
    return this.doc.numPages;
  }

  getPage(index: number): Promise<PdfPageHandle> {
    let p = this.pages.get(index);
    if (!p) {
      p = this.doc.getPage(index + 1).then((page) => new PdfJsPage(index, page));
      this.pages.set(index, p);
    }
    return p;
  }

  async hasEditableAnnotations(): Promise<boolean> {
    const meta = (await this.doc.getMetadata().catch(() => null)) as { info?: { Custom?: Record<string, unknown> } } | null;
    if (meta?.info?.Custom?.["AECOData"]) return true;
    for (let i = 1; i <= this.doc.numPages; i++) {
      const page = await this.doc.getPage(i);
      const annots = (await page.getAnnotations({ intent: "display" })) as { subtype?: string }[];
      if (annots.some((a) => a.subtype && EDITABLE.has(a.subtype))) return true;
    }
    return false;
  }

  async getSheetHints(): Promise<SheetHints> {
    const [pageLabels, outline] = await Promise.all([
      this.doc.getPageLabels().catch(() => null),
      this.flatOutline().catch(() => []),
    ]);
    return { pageLabels, outline };
  }

  /** Bookmarks → { title, page }, depth-first, capped so a pathological outline can't stall us. */
  private async flatOutline(): Promise<{ title: string; page: number }[]> {
    const root = await this.doc.getOutline();
    const out: { title: string; page: number }[] = [];
    type Node = { title: string; dest: unknown; items?: Node[] };
    const stack: Node[] = [...((root ?? []) as Node[])].reverse();
    while (stack.length && out.length < 5000) {
      const n = stack.pop()!;
      try {
        const dest = typeof n.dest === "string" ? await this.doc.getDestination(n.dest) : (n.dest as unknown[] | null);
        const ref = Array.isArray(dest) ? dest[0] : null;
        if (ref && typeof ref === "object") out.push({ title: n.title, page: await this.doc.getPageIndex(ref as never) });
        else if (typeof ref === "number") out.push({ title: n.title, page: ref });
      } catch {
        /* unresolvable bookmark — skip */
      }
      for (const c of [...(n.items ?? [])].reverse()) stack.push(c);
    }
    return out;
  }

  async destroy() {
    this.pages.clear();
    await this.destroyTask();
  }
}

class PdfJsPage implements PdfPageHandle {
  readonly width: number;
  readonly height: number;
  readonly viewTransform: Matrix;

  constructor(
    readonly index: number,
    private page: PDFPageProxy,
  ) {
    const vp = page.getViewport({ scale: 1 });
    this.width = vp.width;
    this.height = vp.height;
    this.viewTransform = vp.transform as unknown as Matrix;
  }

  render(canvas: HTMLCanvasElement, req: RenderRequest): RenderJob {
    // offsetX/offsetY shift the whole page so only the part that intersects the
    // canvas is rasterized — the canvas is viewport-sized, never page-sized,
    // so a 1:1 zoom on an A0 sheet doesn't allocate a 30k×20k bitmap.
    const viewport = this.page.getViewport({ scale: req.scale, offsetX: req.offsetX, offsetY: req.offsetY });
    const task = this.page.render({ canvas, viewport, intent: "display" });
    return {
      promise: task.promise.catch((err: unknown) => {
        if (err instanceof pdfjs.RenderingCancelledException) throw new RenderCancelled();
        throw err;
      }),
      cancel: () => task.cancel(),
    };
  }

  async getText(): Promise<PackedText> {
    const tc = await this.page.getTextContent({ includeMarkedContent: false });
    const runs: TextRun[] = [];
    for (const it of tc.items) {
      if (!("str" in it) || !it.str) continue;
      const t = it.transform as number[];
      runs.push({ s: it.str, t: [t[0]!, t[1]!, t[2]!, t[3]!, t[4]!, t[5]!], w: it.width, h: it.height });
    }
    return packRuns(runs);
  }

  release() {
    this.page.cleanup();
  }
}
