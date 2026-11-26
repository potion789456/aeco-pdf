import { VISION_URL } from "../config";
import { useRef, useState } from "react";
import { insertDetections, markupsOfRun } from "../ai/autoMarkup";
import { extractRegion, toDetectionRequest } from "../ai/regionExtract";
import { detect, VisionError, type DetectResponse } from "../ai/visionClient";
import { cx } from "../components/ui/cx";
import { markupBounds } from "../viewer/model/markupGeometry";
import type { Markup } from "../viewer/model/types";
import { SparkleIcon } from "../viewer/ui/icons";
import { useWorkspace } from "./WorkspaceContext";

const QUICK = ["doors", "smoke detectors", "sprinkler heads", "power outlets", "server racks", "WCs"] as const;
const DPI = 200;
const MAX_SIDE = 4096;

type Status =
  | { kind: "idle" }
  | { kind: "running"; what: string }
  | { kind: "done"; added: number; skipped: number; runId: string; res: DetectResponse }
  | { kind: "error"; message: string };

/**
 * Inspector section for a selected rectangle/cloud:
 *   Find with AI     — zero-shot: Claude looks for "<query>" inside the rectangle
 *   Find similar     — exemplar: the rectangle IS one symbol; find identical ones in the
 *                      visible part of the sheet (template matching — free, exact, offline)
 * Results become shared "AI Detection" markups in one undoable step.
 */
export function AIPanel({ markup }: { markup: Markup }) {
  const { pdf, doc, session, ui, viewerRef } = useWorkspace();
  const [query, setQuery] = useState("doors");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const abort = useRef<AbortController | null>(null);
  if (!VISION_URL || (markup.type !== "rect" && markup.type !== "cloud")) return null;
  const busy = status.kind === "running";

  const finish = async (res: DetectResponse, frame: Parameters<typeof insertDetections>[2]["frame"], q: string, page: number) => {
    const r = insertDetections(doc, res.detections, {
      page,
      frame,
      query: q,
      engine: res.model ?? res.provider,
      requestedBy: session.user.name,
    });
    setStatus({ kind: "done", added: r.ids.length, skipped: r.skippedDuplicates + r.skippedLowConfidence, runId: r.runId, res });
    ui.getState().notify(`AI added ${r.ids.length} × "${q}" — Ctrl+Z to undo the whole run`);
  };

  const fail = (e: unknown) => {
    if ((e as Error).name === "AbortError") return setStatus({ kind: "idle" });
    setStatus({ kind: "error", message: e instanceof VisionError || e instanceof Error ? e.message : String(e) });
  };

  /** Zero-shot: search inside the selected rectangle. */
  const findWithAI = async () => {
    const q = query.trim();
    if (!q) return;
    abort.current = new AbortController();
    setStatus({ kind: "running", what: `Looking for ${q}…` });
    try {
      const img = await extractRegion(pdf, markup.page, markupBounds(markup), { dpi: DPI, maxSide: MAX_SIDE });
      const res = await detect(toDetectionRequest(session.room, img, q, { provider: "claude" }), await session.getToken(), abort.current.signal);
      await finish(res, img, q, markup.page);
    } catch (e) {
      fail(e);
    }
  };

  /** Exemplar: the selected rectangle is one symbol; find its twins in the visible part of the sheet. */
  const findSimilar = async () => {
    const view = viewerRef.current?.visiblePdfBox();
    if (!view || view.page !== markup.page) return setStatus({ kind: "error", message: "Show the page you want to search" });
    const q = query.trim() || markup.label || "similar symbol";
    abort.current = new AbortController();
    setStatus({ kind: "running", what: "Finding identical symbols in view…" });
    try {
      // Render the search area first, then the exemplar at the SAME scale (template matching needs 1:1).
      const hay = await extractRegion(pdf, view.page, view.box, { dpi: DPI, maxSide: MAX_SIDE });
      const ex = await extractRegion(pdf, markup.page, markupBounds(markup), { dpi: hay.scale * 72, maxSide: 1e6 });
      const req = toDetectionRequest(session.room, hay, q, { provider: "template", exemplarPngBase64: ex.base64 });
      const res = await detect(req, await session.getToken(), abort.current.signal);
      // The exemplar itself is found too — the dedupe step skips it if it overlaps an existing AI box;
      // otherwise it's a legitimate count of one more instance.
      await finish(res, hay, q, view.page);
    } catch (e) {
      fail(e);
    }
  };

  const selectResults = (runId: string) => {
    const ids = markupsOfRun(doc, markup.page, runId).map((m) => m.id);
    ui.getState().select(ids);
  };

  return (
    <div className="ai-panel" data-testid="ai-panel">
      <span className="ai-title">
        <SparkleIcon /> Find in drawing
      </span>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && !busy && void findWithAI()}
        placeholder="What to find, e.g. doors"
        aria-label="What to find"
        data-testid="ai-query"
      />
      <div className="ai-chips">
        {QUICK.map((q) => (
          <button key={q} className={cx("chip", query === q && "on")} onClick={() => setQuery(q)}>
            {q}
          </button>
        ))}
      </div>
      <div className="actions">
        <button className="btn ghost" disabled={busy} onClick={() => void findSimilar()} data-testid="ai-similar" title="Treat this rectangle as one symbol and find identical ones in view">
          Find similar in view
        </button>
        <button className="btn primary" disabled={busy || !query.trim()} onClick={() => void findWithAI()} data-testid="ai-find">
          Find in region
        </button>
      </div>
      {status.kind === "running" && (
        <p className="muted small ai-status">
          <span className="spinner" /> {status.what}{" "}
          <button className="link-btn" onClick={() => abort.current?.abort()}>
            Cancel
          </button>
        </p>
      )}
      {status.kind === "error" && <p className="error small" data-testid="ai-error">{status.message}</p>}
      {status.kind === "done" && (
        <div className="ai-result small" data-testid="ai-result">
          <strong>{status.added} added</strong>
          {status.skipped > 0 && <span className="muted"> · {status.skipped} skipped (duplicates/low confidence)</span>}
          <span className="muted">
            {" "}
            · {status.res.provider === "template" ? "template match" : status.res.model} · {(status.res.elapsedMs / 1000).toFixed(1)} s
            {status.res.tiles > 1 ? ` · ${status.res.tiles} tiles` : ""}
          </span>
          {status.added > 0 && (
            <button className="link-btn" onClick={() => selectResults(status.runId)}>
              Select results
            </button>
          )}
          {status.res.provider !== "template" && <p className="muted">AI boxes are approximate — review before relying on counts.</p>}
        </div>
      )}
    </div>
  );
}
