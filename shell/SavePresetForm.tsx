import { useEffect, useRef, useState, type FormEvent } from "react";
import { USER_GROUP } from "../viewer/model/presets";
import { newId, usePresets } from "../viewer/model/store";
import type { DrawableType, MarkupStyle, Preset } from "../viewer/model/types";
import { useWorkspace } from "./WorkspaceContext";

/** Name + group → new shared Tool Chest preset (armed straight away). */
export function SavePresetForm({
  kind,
  style,
  defaultName,
  onDone,
}: {
  kind: DrawableType;
  style: MarkupStyle;
  defaultName: string;
  onDone(): void;
}) {
  const { doc, session, ui } = useWorkspace();
  const presets = usePresets(doc);
  const groups = [...new Set([USER_GROUP, ...presets.map((p) => p.group)])];
  const [name, setName] = useState(defaultName);
  const [group, setGroup] = useState(USER_GROUP);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const preset: Preset = {
      id: newId(),
      name: name.trim(),
      kind,
      style,
      group: group.trim() || USER_GROUP,
      createdBy: session.user.name,
      createdAt: Date.now(),
    };
    doc.addPreset(preset);
    ui.getState().setTool(preset.kind, preset.id);
    onDone();
  };

  return (
    <form className="save-form" onSubmit={submit}>
      <input ref={input} value={name} onChange={(e) => setName(e.target.value)} aria-label="Preset name" data-testid="preset-name" />
      <input list="chest-groups" value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group" />
      <datalist id="chest-groups">
        {groups.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>
      <div className="actions">
        <button type="button" className="btn ghost" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={!name.trim()}>
          Save preset
        </button>
      </div>
    </form>
  );
}
