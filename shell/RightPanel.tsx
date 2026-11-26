import { Kbd } from "../components/ui/kbd";
import { CloseIcon } from "../viewer/ui/icons";
import { Inspector } from "./Inspector";
import { ToolChest } from "./ToolChest";
import { useUi, useWorkspace } from "./WorkspaceContext";

/**
 * Right-hand panel: contextual Inspector on top, shared Tool Chest below.
 * Opens with T, and automatically while something is selected (Figma-style);
 * closing it also clears the selection so it stays closed.
 */
export function RightPanel() {
  const { ui } = useWorkspace();
  const open = useUi((s) => s.panelOpen || (s.selection.length > 0 && s.activeTool === "pan"));
  if (!open) return null;
  return (
    <aside className="chest glass" aria-label="Properties and Tool Chest" data-testid="tool-chest">
      <header className="chest-head">
        <span>Properties</span>
        <Kbd combo="t" subtle />
        <button
          className="icon-btn"
          onClick={() => {
            ui.getState().togglePanel(false);
            ui.getState().select([]);
          }}
          aria-label="Close panel"
        >
          <CloseIcon />
        </button>
      </header>
      <div className="chest-scroll">
        <Inspector />
        <div className="panel-divider">
          <span>Tool Chest</span>
        </div>
        <ToolChest />
      </div>
      <footer className="chest-foot">Keys 1–9 pick presets · Shift+click to multi-select · Esc steps back</footer>
    </aside>
  );
}
