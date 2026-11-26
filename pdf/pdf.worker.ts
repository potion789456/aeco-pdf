/// <reference lib="webworker" />
/**
 * All pdf-lib work runs here: reading annotations on open, Save, Flatten &
 * Export and page edits. pdf-lib parses and re-serialises the whole file —
 * seconds of CPU on a 50 MB set — none of it on the UI thread.
 */
import { readAnnotations, writeAnnotations, type SavePayload } from "./annots";
import { flattenPdf, type FlattenOptions, type FlattenPage } from "./flatten";
import { applyPageOps, type PageOp } from "./pages";

export type PdfJob =
  | { id: number; op: "read"; bytes: ArrayBuffer }
  | { id: number; op: "write"; base: ArrayBuffer; payload: SavePayload; keepPages?: number[] }
  | { id: number; op: "flatten"; base: ArrayBuffer; pages: FlattenPage[]; options: FlattenOptions }
  | { id: number; op: "pages"; base: ArrayBuffer; ops: PageOp[]; sources: ArrayBuffer[] };

const transferables = (v: unknown): Transferable[] => {
  const out: Transferable[] = [];
  const walk = (x: unknown) => {
    if (x instanceof Uint8Array) out.push(x.buffer as ArrayBuffer);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(v);
  return [...new Set(out)];
};

self.onmessage = async (e: MessageEvent<PdfJob>) => {
  const job = e.data;
  try {
    let result: unknown;
    if (job.op === "read") result = await readAnnotations(job.bytes);
    else if (job.op === "write") result = await writeAnnotations(job.base, job.payload, { keepPages: job.keepPages });
    else if (job.op === "flatten") result = await flattenPdf(job.base, job.pages, job.options);
    else result = await applyPageOps(job.base, job.ops, job.sources);
    self.postMessage({ id: job.id, result }, transferables(result));
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const error = /encrypt/i.test(raw)
      ? "This PDF is password-protected or has editing restrictions, so it can't be rewritten. Remove the security in the program that made it and try again."
      : raw;
    self.postMessage({ id: job.id, error });
  }
};
