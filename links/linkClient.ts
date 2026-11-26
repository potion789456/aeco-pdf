import type { LinkJob } from "./links.worker";
import { buildLines, parsePage, unpackRuns, type Line, type PackedText, type PageFrame, type PageRefs } from "./sheetRefs";

/**
 * Promise wrapper around the link worker. Falls back to running on the main
 * thread (still correct, just not off-thread) where module workers aren't
 * available, e.g. very old WebViews.
 */
export class LinkWorkerClient {
  private worker: Worker | null = null;
  private seq = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private pending = new Map<number, { resolve(r: any): void; reject(e: Error): void }>();

  constructor() {
    try {
      this.worker = new Worker(new URL("./links.worker.ts", import.meta.url), { type: "module", name: "batch-link" });
      this.worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
        const p = this.pending.get(e.data.id);
        if (!p) return;
        this.pending.delete(e.data.id);
        if (e.data.result) p.resolve(e.data.result);
        else p.reject(new Error(e.data.error ?? "link worker failed"));
      };
      this.worker.onerror = (e) => {
        const err = new Error(e.message || "link worker crashed");
        this.pending.forEach((p) => p.reject(err));
        this.pending.clear();
      };
    } catch {
      this.worker = null;
    }
  }

  parse(page: number, text: PackedText, frame: PageFrame): Promise<PageRefs> {
    if (!this.worker) return Promise.resolve(parsePage(page, unpackRuns(text), frame));
    return this.post({ id: ++this.seq, kind: "refs", page, text, frame });
  }

  /** Text lines with per-character positions (search, text highlighting). */
  lines(page: number, text: PackedText): Promise<Line[]> {
    if (!this.worker) return Promise.resolve(buildLines(unpackRuns(text)));
    return this.post({ id: ++this.seq, kind: "lines", page, text, frame: { viewTransform: [1, 0, 0, 1, 0, 0], width: 1, height: 1 } });
  }

  private post<T>(job: LinkJob): Promise<T> {
    const { id, text } = job;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      // The packed numbers are transferred (zero-copy); the joined string is cheap to clone.
      this.worker!.postMessage(job, [text.nums.buffer]);
    });
  }

  dispose() {
    this.worker?.terminate();
    this.pending.forEach((p) => p.reject(new Error("cancelled")));
    this.pending.clear();
  }
}
