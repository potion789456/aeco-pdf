import { useEffect, useState, useSyncExternalStore } from "react";
import { DEFAULT_STYLES } from "../viewer/model/presets";
import { markupMeasurements } from "../viewer/model/measure";
import { useDocVersion, usePresets } from "../viewer/model/store";
import type { DrawableMarkup, DrawableType, Markup, MarkupStyle } from "../viewer/model/types";
import { MARKUP_TOOLS, toolDef } from "../viewer/tools";
import { PresetSwatch } from "../viewer/ui/PresetSwatch";
import { StyleEditor } from "../viewer/ui/StyleEditor";
import { AIPanel } from "./AIPanel";
import { Comments, ContentField, CropExtract, LabelField, LinkInspector, SheetNumberField, StatusField } from "./InspectorExtras";
import { SavePresetForm } from "./SavePresetForm";
import { useUi, useWorkspace } from "./WorkspaceContext";

/**
 * Contextual property inspector (top of the right panel):
 *   selection        → edit the selected markup(s) retroactively (writes to Yjs, live for everyone)
 *   armed preset     → edit the shared preset
 *   plain draw tool  → edit *my* default style for that tool (local), or save it as a preset
 *   nothing          → a hint
 */
export function Inspector() {
  const selection = useUi((s) => s.selection);
  const presetId = useUi((s) => s.activePresetId);
  const tool = useUi((s) => s.activeTool);
  if (selection.length) return <SelectionInspector ids={selection} />;
  if (presetId) return <PresetInspector id={presetId} />;
  if ((MARKUP_TOOLS as readonly string[]).includes(tool)) return <ToolStyleInspector kind={tool as DrawableType} />;
  return (
    <section className="inspector">
      <h3>Properties</h3>
      <p className="muted inspector-hint">Select a markup (V, then click) to edit it, or pick a tool or preset to set its style.</p>
      <div className="sel-card">
        <SheetNumberField />
      </div>
    </section>
  );
}

// ── selection ───────────────────────────────────────────────────────────────
function SelectionInspector({ ids }: { ids: readonly string[] }) {
  const { doc, session, ui } = useWorkspace();
  useDocVersion(doc); // live: reflects edits (mine and others') as they stream in
  const peers = useSyncExternalStore(session.presence.subscribe, session.presence.getPeers);
  const saveRequest = useUi((s) => s.saveRequest);
  const [saving, setSaving] = useState(false);
  useEffect(() => void (saveRequest && setSaving(true)), [saveRequest]);
  useEffect(() => setSaving(false), [ids]);

  const all = ids.map((id) => doc.markup(id)).filter((m): m is Markup => !!m);
  if (all.length === 1 && all[0]!.type === "hyperlink") return <LinkInspector link={all[0]!} />;
  // Hyperlinks in a mixed selection are left alone by style / status edits.
  const markups = all.filter((m): m is DrawableMarkup => m.type !== "hyperlink");
  const first = markups[0];
  if (!first) return null;
  const single = markups.length === 1;
  const lockedBy = peers.find((p) => p.grabbing && ids.includes(p.grabbing));
  const alsoViewing = peers.filter((p) => p !== lockedBy && p.selection.some((id) => ids.includes(id)));
  const measures = single ? markupMeasurements(first, doc.calibration(first.page)) : [];

  return (
    <section className="inspector" data-testid="inspector">
      <h3>{single ? "Selection" : `${markups.length} markups selected`}</h3>

      {lockedBy && (
        <div className="lock-banner" style={{ borderColor: lockedBy.user.color }} data-testid="lock-banner">
          <span className="lock-dot" style={{ background: lockedBy.user.color }} />
          {lockedBy.user.name} is editing this right now
        </div>
      )}

      <div className="sel-card">
        {single && (
          <div className="sel-title">
            <PresetSwatch kind={first.type} style={first.style} />
            <span>{first.subject ?? toolDef(first.type).label}</span>
          </div>
        )}
        <StyleEditor
          kind={first.type}
          style={first.style}
          onChange={(patch) => doc.updateStyles(markups.map((m) => m.id), patch)}
        />

        {single && measures.length > 0 && (
          <dl className="measures" data-testid="measures">
            {measures.map((m) => (
              <div key={m.label}>
                <dt>{m.label}</dt>
                <dd>{m.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {single && !doc.calibration(first.page) && first.type !== "length" && (
          <p className="muted small">Calibrate this page (C) to see real-world sizes.</p>
        )}

        {single && <ContentField markup={first} />}
        <StatusField markups={markups} />
        {single && <LabelField markup={first} />}
        {single && <AIPanel key={`ai-${first.id}`} markup={first} />}
        {single && <CropExtract key={first.id} markup={first} />}
        {single && <Comments markup={first} />}

        {single && (
          <p className="meta muted">
            {first.author} · {new Date(first.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
          </p>
        )}
        {alsoViewing.length > 0 && (
          <p className="meta muted">
            Also selected by{" "}
            {alsoViewing.map((p) => (
              <span key={p.clientId} className="name-chip" style={{ background: p.user.color }}>
                {p.user.name}
              </span>
            ))}
          </p>
        )}

        {saving && single ? (
          <SavePresetForm
            kind={first.type}
            style={first.style}
            defaultName={first.subject ? `${first.subject} (copy)` : `${toolDef(first.type).label} preset`}
            onDone={() => setSaving(false)}
          />
        ) : (
          <div className="actions">
            <button
              className="btn ghost"
              onClick={() => {
                if (lockedBy) return ui.getState().notify(`${lockedBy.user.name} is editing this markup right now`, "warn");
                ui.getState().select([]);
                doc.removeMarkups(markups.map((m) => m.id));
              }}
            >
              Delete
            </button>
            {single && (
              <button className="btn primary" onClick={() => setSaving(true)} data-testid="save-preset">
                Save to Tool Chest
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

// ── armed preset ─────────────────────────────────────────────────────────────
function PresetInspector({ id }: { id: string }) {
  const { doc } = useWorkspace();
  const preset = usePresets(doc).find((p) => p.id === id);
  if (!preset) return null;
  return (
    <section className="inspector" data-testid="preset-inspector">
      <h3>Active preset</h3>
      <div className="sel-card">
        <div className="sel-title">
          <PresetSwatch kind={preset.kind} style={preset.style} />
          <input
            className="inline-name"
            value={preset.name}
            onChange={(e) => doc.updatePreset(preset.id, { name: e.target.value })}
            aria-label="Preset name"
          />
        </div>
        <StyleEditor kind={preset.kind} style={preset.style} onChange={(style) => doc.updatePreset(preset.id, { style })} />
        <p className="muted small">
          {preset.group} · shared with everyone on this drawing set{preset.createdBy ? ` · by ${preset.createdBy}` : ""}
        </p>
      </div>
    </section>
  );
}

// ── plain tool ───────────────────────────────────────────────────────────────
function ToolStyleInspector({ kind }: { kind: DrawableType }) {
  const { ui } = useWorkspace();
  const override = useUi((s) => s.toolStyles[kind]);
  const style: MarkupStyle = override ?? DEFAULT_STYLES[kind];
  const [saving, setSaving] = useState(false);
  return (
    <section className="inspector" data-testid="tool-inspector">
      <h3>{toolDef(kind).label}</h3>
      <div className="sel-card">
        <StyleEditor kind={kind} style={style} onChange={(patch) => ui.getState().setToolStyle(kind, { ...style, ...patch })} />
        {saving ? (
          <SavePresetForm kind={kind} style={style} defaultName={`${toolDef(kind).label} preset`} onDone={() => setSaving(false)} />
        ) : (
          <div className="actions">
            {override && (
              <button className="btn ghost" onClick={() => ui.getState().setToolStyle(kind, DEFAULT_STYLES[kind])}>
                Reset
              </button>
            )}
            <button className="btn primary" onClick={() => setSaving(true)}>
              Save as preset
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
