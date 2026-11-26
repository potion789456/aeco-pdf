import { useState, type FormEvent } from "react";
import { newId, useColumns } from "../../viewer/model/store";
import { columnKey, formulaVariables, tryParse } from "../../viewer/model/takeoff";
import type { CustomColumn } from "../../viewer/model/types";
import { CloseIcon } from "../../viewer/ui/icons";
import { useWorkspace } from "../WorkspaceContext";

/** Popover to add/remove shared custom columns (number, text, or formula over quantities). */
export function ColumnEditor({ onClose }: { onClose(): void }) {
  const { doc, session } = useWorkspace();
  const columns = useColumns(doc);
  const [name, setName] = useState("");
  const [type, setType] = useState<CustomColumn["type"]>("formula");
  const [formula, setFormula] = useState("area * 4500");
  const [prefix, setPrefix] = useState("$");
  const vars = formulaVariables(columns);
  const parsed = type === "formula" ? tryParse(formula) : {};
  const unknown =
    type === "formula" && !parsed.error
      ? (formula.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []).filter(
          (t) => !vars.includes(t) && !["min", "max", "round", "ceil", "floor", "abs"].includes(t.toLowerCase()),
        )
      : [];
  const error = parsed.error ?? (unknown.length ? `Unknown name: ${unknown.join(", ")}` : null);
  const valid = name.trim() && !error;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    doc.addColumn({
      id: newId(),
      name: name.trim(),
      key: columnKey(name, columns.map((c) => c.key)),
      type,
      formula: type === "formula" ? formula.trim() : undefined,
      prefix: type !== "text" && prefix ? prefix : undefined,
      decimals: type === "formula" ? 2 : undefined,
      createdBy: session.user.name,
      createdAt: Date.now(),
    });
    setName("");
    setPrefix(type === "formula" ? "$" : "");
  };

  return (
    <div className="col-editor glass" role="dialog" aria-label="Custom columns" data-testid="column-editor">
      <header>
        <strong>Custom columns</strong>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </header>
      {columns.length > 0 && (
        <ul className="col-list">
          {columns.map((c) => (
            <li key={c.id}>
              <span>
                {c.name} <code>{c.key}</code>
                {c.formula && <em> = {c.formula}</em>}
              </span>
              <button className="icon-btn" onClick={() => doc.removeColumn(c.id)} aria-label={`Remove ${c.name}`}>
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="col-form">
        <input placeholder="Column name, e.g. Cost" value={name} onChange={(e) => setName(e.target.value)} data-testid="col-name" />
        <div className="segmented small">
          {(["formula", "number", "text"] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              onClick={() => {
                setType(t);
                setPrefix(t === "formula" ? "$" : ""); // currency default only makes sense for cost formulas
              }}
            >
              {t === "formula" ? "Formula" : t === "number" ? "Number" : "Text"}
            </button>
          ))}
        </div>
        {type === "formula" && (
          <>
            <input
              className="mono"
              value={formula}
              onChange={(e) => setFormula(e.target.value)}
              aria-label="Formula"
              data-testid="col-formula"
            />
            <p className="muted small">
              Use {vars.map((v) => <code key={v}>{v}</code>)} · + − × ÷ ( ) · min max round. Area/length are in the list's units.
            </p>
          </>
        )}
        {type !== "text" && (
          <input placeholder="Prefix (e.g. $)" value={prefix} onChange={(e) => setPrefix(e.target.value)} aria-label="Prefix" />
        )}
        {error && name && <p className="error small">{error}</p>}
        <button className="btn primary" disabled={!valid} data-testid="col-add">
          Add column
        </button>
      </form>
    </div>
  );
}
