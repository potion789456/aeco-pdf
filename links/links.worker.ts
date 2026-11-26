/// <reference lib="webworker" />
/**
 * Batch Link worker: line assembly + regex matching + quad geometry for one
 * page at a time. pdf.js already parses content streams in ITS worker; this
 * one does the text analysis, so a 20k-run title-heavy sheet never blocks the
 * UI thread. Stateless — one message in, one message out.
 */
import { buildLines, parsePage, unpackRuns, type PackedText, type PageFrame } from "./sheetRefs";

/** "refs": sheet references for Batch Link. "lines": text lines with per-character positions (search, highlight). */
export interface LinkJob {
  id: number;
  kind?: "refs" | "lines";
  page: number;
  text: PackedText;
  frame: PageFrame;
}

self.onmessage = (e: MessageEvent<LinkJob>) => {
  const { id, page, text, frame, kind } = e.data;
  try {
    const result = kind === "lines" ? buildLines(unpackRuns(text)) : parsePage(page, unpackRuns(text), frame);
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
