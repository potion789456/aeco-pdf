import { useEffect, useRef, useState } from "react";
import { batchLink } from "../links/batchLink";
import { useUi, useWorkspace } from "./WorkspaceContext";

/**
 * Runs Batch Link when a command asks for it and shows progress with Cancel.
 * All the heavy lifting is off the UI thread (pdf.js worker + link worker);
 * this component only renders a counter.
 */
export function BatchLinkFlow() {
  const { pdf, doc, ui, session } = useWorkspace();
  const req = useUi((s) => s.linkRequest);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!req || abort.current) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    const s = ui.getState();
    const pages = req.scope === "page" ? [s.pageIndex] : Array.from({ length: pdf.numPages }, (_, i) => i);
    setProgress({ done: 0, total: 0 });
    void (async () => {
      try {
        const r = await batchLink(pdf, doc, {
          pages,
          requestedBy: session.user.name,
          signal: ctrl.signal,
          onProgress: (done, total) => setProgress({ done, total }),
        });
        const where = req.scope === "page" ? "on this sheet" : `across ${pdf.numPages} pages`;
        const extra = [r.duplicates && `${r.duplicates} already linked`, r.unresolved && `${r.unresolved} unresolved`].filter(Boolean).join(", ");
        ui.getState().notify(
          r.added
            ? `Linked ${r.added} sheet reference${r.added === 1 ? "" : "s"} ${where}${extra ? ` (${extra})` : ""}`
            : `No new sheet references found ${where}${extra ? ` (${extra})` : ""}`,
        );
        // Flash the new links so you can see what was created.
        if (r.added && !ui.getState().showLinks) {
          ui.getState().toggleShowLinks(true);
          setTimeout(() => ui.getState().toggleShowLinks(false), 2500);
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") ui.getState().notify(`Batch Link failed: ${(e as Error).message}`, "warn");
        else ui.getState().notify("Batch Link cancelled");
      } finally {
        abort.current = null;
        setProgress(null);
      }
    })();
  }, [req]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!progress) return null;
  return (
    <div className="task-pill glass" role="status" data-testid="batch-link-progress">
      <span className="spinner" aria-hidden />
      <span>{progress.total ? `Batch Link · reading sheets ${progress.done}/${progress.total}` : "Batch Link · linking…"}</span>
      <button className="btn ghost small-btn" onClick={() => abort.current?.abort()}>
        Cancel
      </button>
    </div>
  );
}
