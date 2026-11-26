import { parsePageRange } from "./pageRange";
import { useState, type FormEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { isTauri } from "../platform/files";
import { useUi, useWorkspace } from "./WorkspaceContext";

/** Settings: mouse-wheel behaviour, signature, about. */
export function SettingsDialog() {
  const { ui, session } = useWorkspace();
  const open = useUi((s) => s.modal?.kind === "settings");
  const wheel = useUi((s) => s.wheelMode);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && ui.getState().closeModal()}>
      <DialogContent className="dialog" aria-describedby={undefined}>
        {open && (
          <div className="dialog-form" data-testid="settings">
            <DialogTitle>Settings</DialogTitle>
            <div className="field">
              <span>Mouse wheel</span>
              <div className="segmented">
                <button aria-pressed={wheel === "pan"} onClick={() => ui.getState().setWheelMode("pan")} data-testid="wheel-pan">
                  Scrolls (Acrobat)
                </button>
                <button aria-pressed={wheel === "zoom"} onClick={() => ui.getState().setWheelMode("zoom")} data-testid="wheel-zoom">
                  Zooms (Bluebeam)
                </button>
              </div>
              <span className="muted small">Ctrl + wheel (or pinch) always zooms.</span>
            </div>
            <div className="field">
              <span>Signature</span>
              <button className="btn ghost" onClick={() => ui.getState().openSignaturePad(false)}>
                Draw a new signature…
              </button>
            </div>
            <p className="muted small">
              Signed in as <strong>{session.user.name}</strong> — the name on your markups. {isTauri ? "Desktop app" : "Web app"} · version {APP_VERSION}.
            </p>
            <div className="actions">
              <button className="btn primary" onClick={() => ui.getState().closeModal()}>
                Done
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

declare const __APP_VERSION__: string | undefined;
const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";

export { parsePageRange };

/** Extract pages (with their markups) into a new PDF. */
export function ExtractDialog() {
  const { ui, files } = useWorkspace();
  const open = useUi((s) => s.modal?.kind === "extract");
  const page = useUi((s) => s.pageIndex);
  const numPages = useUi((s) => s.numPages);
  const [range, setRange] = useState("");
  const pages = parsePageRange(range || String(page + 1), numPages);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!pages.length) return;
    ui.getState().closeModal();
    files.extract(pages);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && ui.getState().closeModal()}>
      <DialogContent className="dialog">
        {open && (
          <form className="dialog-form" onSubmit={submit}>
            <DialogTitle>Extract pages</DialogTitle>
            <DialogDescription>Save some pages, with their markups, as a new PDF.</DialogDescription>
            <label className="field">
              <span>Pages (e.g. 1-3, 5)</span>
              <input autoFocus value={range} placeholder={String(page + 1)} onChange={(e) => setRange(e.target.value)} data-testid="extract-range" />
            </label>
            <p className="muted small">{pages.length ? `${pages.length} page${pages.length === 1 ? "" : "s"} of ${numPages}` : "No valid pages"}</p>
            <div className="actions">
              <button type="button" className="btn ghost" onClick={() => ui.getState().closeModal()}>
                Cancel
              </button>
              <button className="btn primary" disabled={!pages.length}>
                Extract
              </button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
