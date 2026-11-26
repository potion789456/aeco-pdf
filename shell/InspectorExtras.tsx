import { useState, type FormEvent } from "react";
import { extractRegion, toDetectionRequest, type RegionImage } from "../ai/regionExtract";
import { markupBounds } from "../viewer/model/markupGeometry";
import { newId, useComments, useSheetIndex } from "../viewer/model/store";
import { MARKUP_STATUSES, STATUS_META, type HyperlinkMarkup, type Markup, type MarkupStatus } from "../viewer/model/types";
import { useUi, useWorkspace } from "./WorkspaceContext";

/** Text of a text box / sticky note, and the variant of a text markup. */
export function ContentField({ markup }: { markup: Markup }) {
  const { doc, ui } = useWorkspace();
  if (markup.type === "highlight")
    return (
      <div className="field">
        <span>Type</span>
        <div className="segmented small">
          {(["highlight", "strikeout", "underline"] as const).map((v) => (
            <button key={v} aria-pressed={markup.variant === v} onClick={() => doc.updateGeometry(markup.id, { variant: v })}>
              {v === "highlight" ? "Highlight" : v === "strikeout" ? "Strike out" : "Underline"}
            </button>
          ))}
        </div>
        {markup.content && <span className="muted small quote">“{markup.content}”</span>}
      </div>
    );
  if (markup.type !== "text" && markup.type !== "note") return null;
  return (
    <label className="field">
      <span>{markup.type === "note" ? "Note" : "Text"}</span>
      <textarea
        className="content-input"
        value={markup.content}
        rows={3}
        onChange={(e) => doc.updateGeometry(markup.id, { content: e.target.value })}
        placeholder={markup.type === "note" ? "Write a note…" : "Type…"}
        data-testid="content-input"
      />
      {markup.type === "text" && (
        <button className="link-btn" onClick={() => ui.getState().startTextEdit(markup.id)}>
          Edit on the page (or double-click it)
        </button>
      )}
    </label>
  );
}

/** Label (the Markups List "Label" column), edited from the inspector. */
export function LabelField({ markup }: { markup: Markup }) {
  const { doc } = useWorkspace();
  return (
    <label className="field">
      <span>Label</span>
      <input
        value={markup.label ?? ""}
        placeholder="e.g. Hotel L3 — Zone B"
        onChange={(e) => doc.setLabel(markup.id, e.target.value)}
        data-testid="label-input"
      />
    </label>
  );
}

const WHEN = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * Status of one or more markups. Every change appends "<name> marked as <status>"
 * to each markup's history (same transaction), which shows in the thread below.
 */
export function StatusField({ markups }: { markups: readonly Markup[] }) {
  const { doc, session } = useWorkspace();
  const statuses = new Set(markups.map((m) => m.status ?? "none"));
  const value = statuses.size === 1 ? [...statuses][0]! : "";
  return (
    <label className="field status-field">
      <span>Status</span>
      <span className="status-select" style={{ ["--st" as string]: value ? STATUS_META[value].color : "#94a3b8" }}>
        <span className="status-dot" />
        <select
          value={value}
          onChange={(e) => doc.setStatus(markups.map((m) => m.id), e.target.value as MarkupStatus, session.user.name)}
          data-testid="status-select"
        >
          {!value && <option value="">Mixed…</option>}
          {MARKUP_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_META[s].label}
            </option>
          ))}
        </select>
      </span>
    </label>
  );
}

/**
 * One thread per markup: people's comments (Y.Array, append-only) interleaved
 * with status-history events (h:<id> keys on the markup), in time order.
 */
export function Comments({ markup }: { markup: Markup }) {
  const { doc, session } = useWorkspace();
  const all = useComments(doc).get(markup.id) ?? [];
  const [text, setText] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    doc.addComment({ id: newId(), markupId: markup.id, author: session.user.name, text: text.trim(), at: Date.now() });
    setText("");
  };
  const thread = [
    ...all.map((c) => ({ kind: "comment" as const, at: c.at, key: c.id, c })),
    ...(markup.history ?? []).map((h) => ({ kind: "status" as const, at: h.at, key: h.id, h })),
  ].sort((a, b) => a.at - b.at);
  return (
    <div className="comments">
      <span className="comments-title">
        Activity {thread.length > 0 && <span className="muted">({all.length} comment{all.length === 1 ? "" : "s"})</span>}
      </span>
      {thread.map((t) =>
        t.kind === "comment" ? (
          <p key={t.key} className="comment">
            <strong>{t.c.author}</strong> {t.c.text}
            <span className="muted"> · {WHEN(t.c.at)}</span>
          </p>
        ) : (
          <p key={t.key} className="comment status-event" data-testid="status-event">
            <span className="status-dot" style={{ background: STATUS_META[t.h.to].color }} />
            <span>
              <strong>{t.h.by}</strong> {t.h.to === "none" ? "cleared the status" : <>marked as <strong>{STATUS_META[t.h.to].label}</strong></>} on{" "}
              {WHEN(t.h.at)}
            </span>
          </p>
        ),
      )}
      <form onSubmit={submit} className="comment-form">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a comment…" data-testid="comment-input" />
      </form>
    </div>
  );
}

/** A selected hyperlink: where it goes, retarget it, open it. */
export function LinkInspector({ link }: { link: HyperlinkMarkup }) {
  const { doc, pdf, ui, viewerRef } = useWorkspace();
  const sheets = useSheetIndex(doc);
  const pages = Array.from({ length: pdf.numPages }, (_, i) => i);
  return (
    <section className="inspector" data-testid="link-inspector">
      <h3>Hyperlink</h3>
      <div className="sel-card">
        <p className="link-text">
          “{link.text}” <span className="muted">→</span> {link.target.detail ? `Detail ${link.target.detail} on ` : ""}
          <strong>{sheets.get(link.target.page)?.number ?? link.target.sheet}</strong>
        </p>
        <label className="field">
          <span>Opens</span>
          <select
            value={link.target.page}
            onChange={(e) => {
              const page = Number(e.target.value);
              doc.updateGeometry(link.id, { target: { ...link.target, page, sheet: sheets.get(page)?.number ?? String(page + 1) } });
            }}
            data-testid="link-target"
          >
            {pages.map((p) => (
              <option key={p} value={p}>
                {sheets.get(p)?.number ? `${sheets.get(p)!.number} · ` : ""}page {p + 1}
              </option>
            ))}
          </select>
        </label>
        <p className="muted small">
          {link.origin?.kind === "auto-link" ? `Batch Link · ${link.origin.requestedBy}` : link.author} · Alt+click selects a link, a plain click follows it.
        </p>
        <div className="actions">
          <button
            className="btn ghost"
            onClick={() => {
              ui.getState().select([]);
              doc.removeMarkups([link.id]);
            }}
          >
            Delete
          </button>
          <button className="btn primary" onClick={() => viewerRef.current?.followLink(link.id)}>
            Open sheet
          </button>
        </div>
      </div>
    </section>
  );
}

/** "This sheet is A-101" — corrects the shared sheet index by hand (kept across Batch Link runs). */
export function SheetNumberField() {
  const { doc } = useWorkspace();
  const page = useUi((s) => s.pageIndex);
  const sheet = useSheetIndex(doc).get(page);
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="field">
      <span>Sheet no.</span>
      <input
        value={draft ?? sheet?.number ?? ""}
        placeholder="e.g. A-101 (Batch Link fills this in)"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null && draft !== (sheet?.number ?? "")) doc.setSheetNumber(page, draft);
          setDraft(null);
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        data-testid="sheet-number-input"
      />
    </label>
  );
}

/**
 * Crop & Extract (Phase 6 prep): renders exactly the selected rectangle's
 * region of the PDF at 200 dpi — no markups, independent of zoom — and offers
 * it as PNG / base64. `toDetectionRequest` is the payload the vision service
 * will receive.
 */
export function CropExtract({ markup }: { markup: Markup }) {
  const { pdf, session } = useWorkspace();
  const [img, setImg] = useState<RegionImage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (markup.type !== "rect" && markup.type !== "cloud") return null;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await extractRegion(pdf, markup.page, markupBounds(markup), { dpi: 200 });
      setImg(out);
      // Handy for developers building Phase 6: the exact request body, in the console.
      (window as unknown as { __lastExtract?: unknown }).__lastExtract = { ...out, request: toDetectionRequest(session.room, out) };
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="extract">
      <button className="btn ghost" onClick={() => void run()} disabled={busy} data-testid="crop-extract">
        {busy ? "Extracting…" : "Crop & Extract region"}
      </button>
      {error && <p className="error small">{error}</p>}
      {img && (
        <div className="extract-result" data-testid="extract-result">
          <img src={img.dataUrl} alt="Extracted drawing region" />
          <p className="muted small">
            {img.width} × {img.height} px · {img.dpi} dpi · {(img.blob.size / 1024).toFixed(0)} KB PNG
          </p>
          <div className="actions">
            <button className="btn ghost" onClick={() => void navigator.clipboard?.writeText(img.base64)}>
              Copy base64
            </button>
            <a className="btn ghost" href={img.dataUrl} download={`region-p${img.page + 1}.png`}>
              Download PNG
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
