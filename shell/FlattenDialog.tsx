import { useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
// NB: nothing from ../export/flatten here — that module pulls in pdf-lib, which belongs in the worker bundle only.
import { isExported as shouldExport, STATUS_META } from "../viewer/model/types";
import { useUi, useWorkspace } from "./WorkspaceContext";

/**
 * Flatten & Export: a copy of the original PDF with markups baked into the
 * drawing (vector content), Rejected / Void left out, hyperlinks as native PDF
 * links. The work happens in a Web Worker; this is only the form.
 */
export function FlattenDialog() {
  const { ui } = useWorkspace();
  const open = useUi((s) => s.modal?.kind === "flatten");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && ui.getState().closeModal()}>
      <DialogContent className="dialog" aria-describedby={undefined}>
        {open && <FlattenForm />}
      </DialogContent>
    </Dialog>
  );
}

function FlattenForm() {
  const { doc, ui, ds } = useWorkspace();
  const [links, setLinks] = useState(true);
  const [labels, setLabels] = useState(true);
  const [onlyMarked, setOnlyMarked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const summary = useMemo(() => {
    let flat = 0;
    let skipped = 0;
    let linkCount = 0;
    const pages = new Set<number>();
    for (const m of doc.allMarkups()) {
      if (m.type === "hyperlink") linkCount++;
      else if (shouldExport(m)) {
        flat++;
        pages.add(m.page);
      } else skipped++;
    }
    return { flat, skipped, linkCount, pages: pages.size };
  }, [doc]);

  const run = async () => {
    setBusy(true);
    setError(null);
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const t0 = performance.now();
      const { outcome, stats, bytes } = await ds.flatten({ links, labels, onlyMarkedPages: onlyMarked });
      if (outcome.kind === "cancelled") return;
      ui.getState().closeModal();
      ui.getState().notify(
        `Exported ${stats.flattened} markup${stats.flattened === 1 ? "" : "s"} on ${stats.pages} page${stats.pages === 1 ? "" : "s"}` +
          (stats.links ? ` · ${stats.links} links` : "") +
          ` · ${(bytes / 1048576).toFixed(1)} MB in ${((performance.now() - t0) / 1000).toFixed(1)} s`,
      );
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      abort.current = null;
      setBusy(false);
    }
  };

  return (
    <div className="dialog-form" data-testid="flatten-dialog">
      <DialogTitle>Flatten &amp; Export PDF</DialogTitle>
      <DialogDescription>
        A standalone copy for people outside the review: markups are drawn into the sheets, so any PDF viewer shows them — and nobody
        can edit them.
      </DialogDescription>
      <ul className="export-summary" data-testid="flatten-summary">
        <li>
          <strong>{summary.flat}</strong> markup{summary.flat === 1 ? "" : "s"} on {summary.pages} page{summary.pages === 1 ? "" : "s"} will be flattened
        </li>
        {summary.skipped > 0 && (
          <li className="muted">
            {summary.skipped} {STATUS_META.rejected.label} / {STATUS_META.void.label} markup{summary.skipped === 1 ? "" : "s"} left out
          </li>
        )}
      </ul>
      <label className="check">
        <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Include measurement labels
      </label>
      <label className="check">
        <input type="checkbox" checked={links} onChange={(e) => setLinks(e.target.checked)} disabled={!summary.linkCount} /> Keep{" "}
        {summary.linkCount || "no"} sheet hyperlink{summary.linkCount === 1 ? "" : "s"} clickable
      </label>
      <label className="check">
        <input type="checkbox" checked={onlyMarked} onChange={(e) => setOnlyMarked(e.target.checked)} /> Only pages with markups
      </label>
      {error && <p className="error small">{error}</p>}
      <div className="actions">
        <button type="button" className="btn ghost" onClick={() => (busy ? abort.current?.abort() : ui.getState().closeModal())}>
          Cancel
        </button>
        <button type="button" className="btn primary" onClick={() => void run()} disabled={busy} data-testid="flatten-export">
          {busy ? (
            <>
              <span className="spinner" aria-hidden /> Exporting…
            </>
          ) : (
            "Export PDF"
          )}
        </button>
      </div>
    </div>
  );
}
