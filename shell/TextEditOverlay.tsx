import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { boundsOf } from "../viewer/geometry";
import { outline } from "../viewer/model/markupGeometry";
import { useMarkup } from "../viewer/model/store";
import { CSS_FONT_FAMILY, DEFAULT_FONT_SIZE, LINE_HEIGHT, TEXT_PAD } from "../viewer/model/textLayout";
import type { NoteMarkup, TextBoxMarkup } from "../viewer/model/types";
import { useUi, useWorkspace } from "./WorkspaceContext";

/**
 * In-place editor for text boxes (a textarea laid exactly over the box, at
 * the current zoom) and sticky notes (a note card next to the icon).
 * Typing streams into the shared document; an empty box is removed on close.
 */
export function TextEditOverlay() {
  const { doc } = useWorkspace();
  const id = useUi((s) => s.editingText);
  const m = useMarkup(doc, id);
  if (!id || !m || (m.type !== "text" && m.type !== "note")) return null;
  return m.type === "text" ? <TextBoxEditor key={id} m={m} /> : <NoteEditor key={id} m={m} />;
}

/** Re-render on every repaint (pan / zoom) so the editor stays glued to the drawing. */
function useViewTick() {
  const { viewerRef } = useWorkspace();
  const [, setTick] = useState(0);
  useEffect(() => viewerRef.current?.onView(() => setTick((t) => t + 1)), [viewerRef]);
}

function finish(ui: ReturnType<typeof useWorkspace>["ui"], doc: ReturnType<typeof useWorkspace>["doc"], id: string) {
  const m = doc.markup(id);
  ui.getState().endTextEdit();
  if (m && (m.type === "text" || m.type === "note") && !m.content.trim()) {
    ui.getState().select([]);
    doc.removeMarkups([id]);
  }
}

function TextBoxEditor({ m }: { m: TextBoxMarkup }) {
  const { viewerRef, ui, doc } = useWorkspace();
  useViewTick();
  const ref = useRef<HTMLTextAreaElement>(null);
  const viewer = viewerRef.current;
  const box = viewer?.screenBox(m.page, outline(m));
  useLayoutEffect(() => {
    ref.current?.focus();
    ref.current?.setSelectionRange(m.content.length, m.content.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!viewer || !box) return null;
  const zoom = viewer.zoomLevel;
  const fs = (m.style.fontSize ?? DEFAULT_FONT_SIZE) * zoom;
  const style: CSSProperties = {
    left: box.x0,
    top: box.y0,
    width: box.x1 - box.x0,
    height: box.y1 - box.y0,
    fontSize: fs,
    lineHeight: LINE_HEIGHT,
    fontFamily: CSS_FONT_FAMILY,
    padding: TEXT_PAD * zoom,
    color: m.style.stroke,
  };

  /** Grow the box downward (on screen) when the text no longer fits. */
  const fit = (el: HTMLTextAreaElement) => {
    const need = el.scrollHeight;
    const have = box.y1 - box.y0;
    if (need <= have + 1) return;
    const a = viewer.toPdfPoint({ x: box.x0, y: box.y0 });
    const b = viewer.toPdfPoint({ x: box.x1, y: box.y0 + need + 2 });
    if (!a || !b) return;
    const bb = boundsOf([a, b]);
    doc.updateGeometry(m.id, { x: bb.minX, y: bb.minY, w: bb.maxX - bb.minX, h: bb.maxY - bb.minY });
  };

  return (
    <textarea
      ref={ref}
      className="text-editor"
      style={style}
      value={m.content}
      placeholder="Type…"
      spellCheck
      onChange={(e) => {
        doc.updateGeometry(m.id, { content: e.target.value });
        fit(e.target);
      }}
      onBlur={() => finish(ui, doc, m.id)}
      onKeyDown={(e) => {
        if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
      data-testid="text-editor"
    />
  );
}

function NoteEditor({ m }: { m: NoteMarkup }) {
  const { viewerRef, ui, doc } = useWorkspace();
  useViewTick();
  const ref = useRef<HTMLTextAreaElement>(null);
  const viewer = viewerRef.current;
  const box = viewer?.screenBox(m.page, outline(m));
  const card = useRef<HTMLDivElement>(null);
  // After the click that placed the note has finished (its mousedown would steal focus back).
  useEffect(() => {
    const t = setTimeout(() => ref.current?.focus(), 0);
    return () => clearTimeout(t);
  }, []);
  // Click / tap anywhere else closes the note (like Acrobat's pop-up notes).
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!card.current?.contains(e.target as Node)) finish(ui, doc, m.id);
    };
    window.addEventListener("pointerdown", down, true);
    return () => window.removeEventListener("pointerdown", down, true);
  }, [ui, doc, m.id]);
  if (!viewer || !box) return null;
  const left = Math.min(box.x1 + 8, window.innerWidth - 280);
  return (
    <div ref={card} className="note-card glass" style={{ left: Math.max(8, left), top: Math.max(60, box.y0) }} data-testid="note-editor">
      <div className="note-head">
        <strong>{m.author}</strong>
        <span className="muted small">{new Date(m.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
      </div>
      <textarea
        ref={ref}
        value={m.content}
        placeholder="Write a note…"
        onChange={(e) => doc.updateGeometry(m.id, { content: e.target.value })}
        onKeyDown={(e) => {
          if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
          if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
            e.preventDefault();
            finish(ui, doc, m.id);
          }
        }}
        data-testid="note-input"
      />
      <div className="actions">
        <button
          className="btn ghost"
          onClick={() => {
            ui.getState().endTextEdit();
            ui.getState().select([]);
            doc.removeMarkups([m.id]);
          }}
        >
          Delete
        </button>
        <button className="btn primary" onClick={() => finish(ui, doc, m.id)} data-testid="note-done">
          Done
        </button>
      </div>
    </div>
  );
}
