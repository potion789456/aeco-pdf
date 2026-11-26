import { useCallback, useEffect, useRef, type ChangeEvent } from "react";
import { cx } from "../components/ui/cx";
import { Tooltip } from "../components/ui/tooltip";
import type { PdfDocumentHandle } from "../viewer/pdf/engine";
import { openPdf } from "../viewer/pdf/pdfjsEngine";
import { NEW_COLOR, OLD_COLOR } from "../viewer/render/RevisionCompositor";
import { CloseIcon } from "../viewer/ui/icons";
import { useUi, useWorkspace } from "./WorkspaceContext";

/**
 * Owns the second (revision) PDF: pick → open → hand to the ViewerController.
 * Returns the hidden <input> to render plus pick/close actions for commands.
 */
export function useRevisionLoader() {
  const { ui, viewerRef } = useWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const handle = useRef<PdfDocumentHandle | null>(null);

  const close = useCallback(() => {
    viewerRef.current?.setRevision(null);
    void handle.current?.destroy();
    handle.current = null;
    ui.getState().setRevision(null);
  }, [ui, viewerRef]);

  useEffect(() => close, [close]); // free the revision's worker memory on unmount

  const onChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const pdf = await openPdf({ kind: "data", data: new Uint8Array(await file.arrayBuffer()), name: file.name });
      close();
      handle.current = pdf;
      viewerRef.current?.setRevision(pdf);
      ui.getState().setRevision({ name: file.name, numPages: pdf.numPages, mix: 0.5, colorize: true });
      if (pdf.numPages !== ui.getState().numPages)
        ui.getState().notify(`Revision has ${pdf.numPages} pages vs ${ui.getState().numPages} — pages are compared by number`, "warn");
    } catch (err) {
      ui.getState().notify(`Couldn't open revision: ${(err as Error).message}`, "warn");
    }
  };

  const element = (
    <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={onChange} data-testid="revision-input" />
  );
  return { element, pick: () => input.current?.click(), close };
}

/**
 * Floating control for the revision overlay: legend, cross-fade slider,
 * hold-to-flash, colour toggle. The blending itself is RevisionCompositor.
 */
export function RevisionBar({ onClose }: { onClose(): void }) {
  const { ui } = useWorkspace();
  const rev = useUi((s) => s.revision);
  const page = useUi((s) => s.pageIndex);
  const flashFrom = useRef<number | null>(null);
  if (!rev) return null;
  const set = ui.getState().updateRevision;
  const pct = Math.round(rev.mix * 100);

  const flashStart = () => {
    flashFrom.current = rev.mix;
    set({ mix: rev.mix < 0.5 ? 1 : 0 });
  };
  const flashEnd = () => {
    if (flashFrom.current !== null) set({ mix: flashFrom.current });
    flashFrom.current = null;
  };

  return (
    <div className="revision-bar glass" data-testid="revision-bar" role="toolbar" aria-label="Revision overlay">
      <span className="rev-title" title={rev.name}>
        Overlay: <strong>{rev.name}</strong>
        {page >= rev.numPages && <span className="error"> · no page {page + 1} in revision</span>}
      </span>
      {rev.colorize && (
        <span className="rev-legend">
          <span className="rev-key" style={{ background: OLD_COLOR }} /> removed
          <span className="rev-key" style={{ background: NEW_COLOR }} /> added
          <span className="rev-key" style={{ background: "#111" }} /> unchanged
        </span>
      )}
      <span className="tb-divider" />
      <button className={cx("chip", rev.mix === 0 && "on")} onClick={() => set({ mix: 0 })}>
        Current
      </button>
      <input
        type="range"
        min={0}
        max={100}
        value={pct}
        onChange={(e) => set({ mix: Number(e.target.value) / 100 })}
        aria-label="Cross-fade between current and revision"
        data-testid="revision-mix"
      />
      <button className={cx("chip", rev.mix === 1 && "on")} onClick={() => set({ mix: 1 })}>
        Revision
      </button>
      <Tooltip label="Hold to flash to the other issue">
        <button
          className="chip"
          onPointerDown={flashStart}
          onPointerUp={flashEnd}
          onPointerLeave={flashEnd}
          data-testid="revision-flash"
        >
          Flash
        </button>
      </Tooltip>
      <label className="mt-check">
        <input type="checkbox" checked={rev.colorize} onChange={(e) => set({ colorize: e.target.checked })} /> Colour
      </label>
      <button className="icon-btn" onClick={onClose} aria-label="Close overlay">
        <CloseIcon />
      </button>
    </div>
  );
}
