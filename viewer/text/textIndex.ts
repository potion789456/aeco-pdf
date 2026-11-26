import { LinkWorkerClient } from "../../links/linkClient";
import type { Line } from "../../links/sheetRefs";
import type { PdfDocumentHandle } from "../pdf/engine";
import { searchLines, type SearchHit } from "./textSelect";

/**
 * Per-document cache of text lines (pdf.js text → characters with positions).
 * Extraction runs in the pdf.js worker; line assembly in the link worker; so
 * search on a 300-sheet set never blocks drawing.
 */
export class TextIndex {
  private cache = new Map<number, Line[]>();
  private pending = new Map<number, Promise<Line[]>>();
  private client: LinkWorkerClient | null = null;
  private listeners = new Set<(page: number) => void>();

  constructor(private pdf: PdfDocumentHandle) {}

  /** Lines if already loaded (else null, and loading starts). */
  peek(page: number): Line[] | null {
    const hit = this.cache.get(page);
    if (hit) return hit;
    void this.load(page);
    return null;
  }

  load(page: number): Promise<Line[]> {
    const hit = this.cache.get(page);
    if (hit) return Promise.resolve(hit);
    let p = this.pending.get(page);
    if (!p) {
      p = (async () => {
        const handle = await this.pdf.getPage(page);
        const text = await handle.getText();
        const lines = await (this.client ??= new LinkWorkerClient()).lines(page, text);
        this.cache.set(page, lines);
        this.pending.delete(page);
        this.listeners.forEach((l) => l(page));
        return lines;
      })();
      p.catch(() => this.pending.delete(page));
      this.pending.set(page, p);
    }
    return p;
  }

  /** Called when a page's lines arrive (the viewer repaints a pending highlight). */
  onLoad(fn: (page: number) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /**
   * Search every page, starting at `from`, reporting hits as pages complete.
   * Returns all hits in page order. Abort with `signal`.
   */
  async search(query: string, from: number, onPage: (hits: SearchHit[], done: number) => void, signal?: AbortSignal): Promise<SearchHit[]> {
    const n = this.pdf.numPages;
    const all: SearchHit[][] = new Array(n);
    let done = 0;
    for (let k = 0; k < n; k++) {
      if (signal?.aborted) break;
      const page = (from + k) % n;
      const hits = searchLines(page, await this.load(page), query);
      all[page] = hits;
      done++;
      onPage(all.flat().filter(Boolean), done);
    }
    return all.flat().filter(Boolean);
  }

  dispose() {
    this.client?.dispose();
    this.listeners.clear();
  }
}
