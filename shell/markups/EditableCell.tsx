import { useEffect, useRef, useState } from "react";

/**
 * Double-click (or Enter on a focused cell) to edit. Enter/blur commits, Esc cancels.
 * Commits are single Yjs transactions, so every collaborator's table updates.
 */
export function EditableCell({
  value,
  display,
  numeric,
  placeholder,
  onCommit,
}: {
  value: string | number | null;
  display: string;
  numeric?: boolean;
  placeholder?: string;
  onCommit(v: string | number | null): void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  if (!editing)
    return (
      <span
        className="mt-editable"
        tabIndex={0}
        title="Double-click to edit"
        onDoubleClick={(e) => {
          e.stopPropagation();
          setDraft(value === null ? "" : String(value));
          setEditing(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            setDraft(value === null ? "" : String(value));
            setEditing(true);
          }
        }}
      >
        {display || <span className="mt-placeholder">{placeholder ?? ""}</span>}
      </span>
    );

  const commit = () => {
    setEditing(false);
    const t = draft.trim();
    if (!numeric) return onCommit(t);
    if (t === "") return onCommit(null);
    const n = Number(t.replace(/,/g, ""));
    if (Number.isFinite(n)) onCommit(n);
  };
  return (
    <input
      ref={input}
      className="mt-input"
      value={draft}
      inputMode={numeric ? "decimal" : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") {
          e.stopPropagation();
          setEditing(false);
        }
      }}
    />
  );
}
