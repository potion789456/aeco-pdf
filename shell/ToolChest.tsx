import { cx } from "../components/ui/cx";
import { Kbd } from "../components/ui/kbd";
import { Tooltip } from "../components/ui/tooltip";
import { usePresets } from "../viewer/model/store";
import type { Preset } from "../viewer/model/types";
import { TrashIcon } from "../viewer/ui/icons";
import { PresetSwatch } from "../viewer/ui/PresetSwatch";
import { useUi, useWorkspace } from "./WorkspaceContext";

/**
 * The shared Tool Chest list, grouped. Click (or 1–9) arms a preset; its
 * options then appear in the Inspector above. Read from / written to Yjs, so
 * the whole review team shares one chest in real time.
 */
export function ToolChest() {
  const { doc } = useWorkspace();
  const presets = usePresets(doc);

  const groups = new Map<string, { preset: Preset; slot: number }[]>();
  presets.forEach((preset, i) => {
    const list = groups.get(preset.group) ?? [];
    list.push({ preset, slot: i + 1 });
    groups.set(preset.group, list);
  });

  if (!presets.length) return <p className="muted chest-empty">Syncing tool chest…</p>;
  return (
    <>
      {[...groups].map(([group, items]) => (
        <section key={group} className="chest-section">
          <h3>{group}</h3>
          {items.map(({ preset, slot }) => (
            <PresetRow key={preset.id} preset={preset} slot={slot} />
          ))}
        </section>
      ))}
    </>
  );
}

function PresetRow({ preset, slot }: { preset: Preset; slot: number }) {
  const { doc, ui } = useWorkspace();
  const active = useUi((s) => s.activePresetId === preset.id);
  return (
    <div className={cx("preset", active && "active")}>
      <div className="preset-row">
        <button
          className="preset-main"
          onClick={() => ui.getState().setTool(preset.kind, preset.id)}
          aria-pressed={active}
          data-testid="preset"
          data-preset={preset.name}
        >
          <PresetSwatch kind={preset.kind} style={preset.style} />
          <span className="preset-name">{preset.name}</span>
          {slot <= 9 && <Kbd combo={String(slot)} subtle />}
        </button>
        <Tooltip label="Delete preset (undoable)">
          <button
            className="icon-btn"
            onClick={() => {
              if (ui.getState().activePresetId === preset.id) ui.getState().setTool(preset.kind);
              doc.removePreset(preset.id);
            }}
            aria-label={`Delete ${preset.name}`}
          >
            <TrashIcon />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
