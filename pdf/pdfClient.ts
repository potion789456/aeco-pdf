import type { ImportResult, SavePayload } from "./annots";
import type { FlattenOptions, FlattenPage, FlattenStats } from "./flatten";
import type { PageOp, PageOpsResult } from "./pages";
import type { PdfJob } from "./pdf.worker";

type Pending = { resolve(v: unknown): void; reject(e: Error): void };
type JobBody = PdfJob extends infer J ? (J extends { id: number } ? Omit<J, "id"> : never) : never;

/**
 * Main-thread handle on the PDF worker. One long-lived worker per open
 * document; jobs are queued. Bytes we still need are copied before sending
 * (the copy is transferred, so there's no second copy in flight).
 */
export class PdfWorker {
  private worker: Worker;
  private seq = 0;
  private pending = new Map<number, Pending>();

  constructor() {
    this.worker = new Worker(new URL("./pdf.worker.ts", import.meta.url), { type: "module", name: "pdf-lib" });
    this.worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.error !== undefined) p.reject(new Error(e.data.error));
      else p.resolve(e.data.result);
    };
    this.worker.onerror = (e) => {
      const err = new Error(e.message || "PDF worker crashed");
      this.pending.forEach((p) => p.reject(err));
      this.pending.clear();
    };
  }

  private run<T>(body: JobBody, transfer: ArrayBuffer[]): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker.postMessage({ ...body, id }, transfer);
    });
  }

  read(bytes: ArrayBuffer): Promise<ImportResult> {
    const copy = bytes.slice(0);
    return this.run({ op: "read", bytes: copy }, [copy]);
  }

  write(base: ArrayBuffer, payload: SavePayload, keepPages?: number[]): Promise<Uint8Array> {
    const copy = base.slice(0);
    return this.run({ op: "write", base: copy, payload, keepPages }, [copy]);
  }

  flatten(base: ArrayBuffer, pages: FlattenPage[], options: FlattenOptions): Promise<{ bytes: Uint8Array; stats: FlattenStats }> {
    const copy = base.slice(0);
    return this.run({ op: "flatten", base: copy, pages, options }, [copy]);
  }

  pages(base: ArrayBuffer, ops: PageOp[], sources: ArrayBuffer[]): Promise<PageOpsResult> {
    const copy = base.slice(0);
    return this.run({ op: "pages", base: copy, ops, sources }, [copy, ...sources]);
  }

  dispose() {
    this.worker.terminate();
    this.pending.forEach((p) => p.reject(new Error("cancelled")));
    this.pending.clear();
  }
}

/** Uint8Array → a tight ArrayBuffer (no shared/oversized backing store). */
export const toBuffer = (u: Uint8Array): ArrayBuffer => (u.byteOffset === 0 && u.byteLength === u.buffer.byteLength ? (u.buffer as ArrayBuffer) : (u.slice().buffer as ArrayBuffer));
