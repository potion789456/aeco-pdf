import { useState } from "react";
import { cx } from "../components/ui/cx";
import { Kbd } from "../components/ui/kbd";
import { Menu, MenuItem } from "../components/ui/menu";
import { Tooltip } from "../components/ui/tooltip";
import { useCalibration, usePresets } from "../viewer/model/store";
import { AVAILABLE_TOOLS, toolDef, type ToolDef } from "../viewer/tools";
import type { ToolId } from "../viewer/tools/types";
import { ChevronDown, RulerIcon, ToolIcon } from "../viewer/ui/icons";
import { PresetSwatch } from "../viewer/ui/PresetSwatch";
import { useUi, useWorkspace } from "./WorkspaceContext";

/**
 * Bottom tool strip — the visible way in for mouse and touch users (keyboard
 * users have single-key shortcuts and ⌘K). Groups collapse to their last-used
 * tool with a small chooser, so the strip stays short enough for a phone.
 */
const SINGLES: ToolId[] = ["pan", "highlight", "ink", "text", "note", "signature"];
const GROUPS: { id: string; label: string; tools: ToolId[] }[] = [
  { id: "textmarkup", label: "Text markup", tools: ["highlight", "strikeout", "underline"] },
  { id: "shapes", label: "Shapes", tools: ["rect", "ellipse", "cloud", "line", "polyline"] },
  { id: "measure", label: "Measure", tools: ["length", "polyline", "calibrate", "room"] },
];

export function ToolStrip() {
  const { ui, doc, viewerRef } = useWorkspace();
  const tool = useUi((s) => s.activeTool);
  const presetId = useUi((s) => s.activePresetId);
  const zoom = useUi((s) => s.zoom);
  const page = useUi((s) => s.pageIndex);
  const calibration = useCalibration(doc, page);
  const presets = usePresets(doc);
  const preset = presetId ? presets.find((p) => p.id === presetId) : undefined;
  const available = new Set(AVAILABLE_TOOLS.map((t) => t.id));
  const [lastShape, setLastShape] = useState<ToolId>("rect");
  const [lastMark, setLastMark] = useState<ToolId>("highlight");
  const def = toolDef(tool);
  const pick = (id: ToolId) => ui.getState().setTool(id);

  const button = (id: ToolId, extra?: string) => {
    const t = toolDef(id);
    return (
      <Tooltip key={id + (extra ?? "")} label={t.label} shortcut={t.shortcut}>
        <button
          className={cx("ts-btn", tool === id && !preset && "on")}
          aria-pressed={tool === id && !preset}
          aria-label={t.label}
          onClick={() => pick(id)}
          data-testid={`tool-${id}`}
        >
          <ToolIcon id={id} />
          <span className="ts-label">{t.short}</span>
        </button>
      </Tooltip>
    );
  };

  const group = (g: (typeof GROUPS)[number], current: ToolId, remember: (id: ToolId) => void) => {
    const tools = g.tools.filter((t) => available.has(t));
    const shown = tools.includes(tool) && g.id !== "measure" ? tool : current;
    return (
      <span className="ts-group" key={g.id}>
        {button(shown)}
        <Menu label={`More ${g.label.toLowerCase()} tools`} button={<ChevronDown size={12} />} className="ts-more" placement="above" align="center" testId={`group-${g.id}`}>
          {(close) =>
            tools.map((id: ToolId) => (
              <MenuItem
                key={id}
                onSelect={() => {
                  close();
                  remember(id);
                  pick(id);
                }}
                shortcut={<Kbd combo={toolDef(id).shortcut} subtle />}
                testId={`menu-tool-${id}`}
              >
                <span className="menu-tool">
                  <ToolIcon id={id} /> {toolDef(id).label}
                </span>
              </MenuItem>
            ))
          }
        </Menu>
      </span>
    );
  };

  return (
    <div className="hud">
      {(preset || def.hint) && (
        <div className="hud-hint glass" key={tool + (presetId ?? "")} role="status">
          {preset ? (
            <>
              <PresetSwatch kind={preset.kind} style={preset.style} size={16} /> {preset.name}
            </>
          ) : (
            def.hint
          )}
          <span className="hud-hint-sep" />
          <Kbd combo="escape" subtle /> done
        </div>
      )}
      <div className="toolstrip glass" role="toolbar" aria-label="Tools" data-testid="toolstrip">
        {button("pan")}
        <span className="tb-divider" />
        {group(GROUPS[0]!, lastMark, setLastMark)}
        {SINGLES.slice(2).map((id) => button(id))}
        <span className="tb-divider" />
        {group(GROUPS[1]!, lastShape, setLastShape)}
        {group(GROUPS[2]!, "length", () => {})}
        <span className="tb-divider" />
        <Tooltip label={calibration ? "Recalibrate this page" : "Set the scale for this page"} shortcut="c">
          <button className={cx("ts-seg", !calibration && "tb-warn")} onClick={() => pick("calibrate")} data-testid="scale">
            <RulerIcon />
            <span>{calibration ? calibration.label : "No scale"}</span>
          </button>
        </Tooltip>
        <Tooltip label="Zoom to fit" shortcut="shift+1">
          <button className="ts-seg tb-zoom" onClick={() => viewerRef.current?.fit()} data-testid="zoom">
            {Math.round(zoom * 100)}%
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

export type { ToolDef };
