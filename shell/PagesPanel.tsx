import { memo, useEffect, useRef, useState } from "react";
import { cx } from "../components/ui/cx";
import { Menu, MenuItem, MenuSeparator } from "../components/ui/menu";
import { useSheetIndex } from "../viewer/model/store";
import type { PdfDocumentHandle } from "../viewer/pdf/engine";
import { CloseIcon, MoreIcon } from "../viewer/ui/icons";
import { useUi, useWorkspace } from "./WorkspaceContext";

const THUMB_W = 132;

/**
 * Page thumbnails: jump to a page, and organise the document — rotate,
 * delete, insert blank or from another PDF, extract, drag to reorder.
 * Thumbnails render lazily (only when scrolled into view), one at a time.
 */
export function PagesPanel() {
  const open = useUi((s) => s.pagesOpen);
  if (!open) return null;
  return <Panel />;
}

function Panel() {
  const { ui, pdf, doc, files } = useWorkspace();
  const page = useUi((s) => s.pageIndex);
  const numPages = useUi((s) => s.numPages);
  const sheets = useSheetIndex(doc);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: "nearest" });
  }, [page]);

  const del = (i: number) => {
    if (numPages <= 1) return ui.getState().notify("A PDF needs at least one page", "warn");
    void files.editPages([{ op: "delete", page: i }], `Delete page ${i + 1}?`);
  };

  return (
    <aside className="pages-panel glass" aria-label="Pages" data-testid="pages-panel">
      <header className="chest-head">
        <span>Pages</span>
        <button className="icon-btn" onClick={() => ui.getState().togglePages(false)} aria-label="Close pages">
          <CloseIcon />
        </button>
      </header>
      <div className="pages-list" ref={list}>
        {Array.from({ length: numPages }, (_, i) => (
          <div
            key={i}
            data-page={i}
            className={cx("page-thumb", i === page && "current", over === i && drag !== null && drag !== i && "drop")}
            draggable
            onDragStart={(e) => {
              setDrag(i);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", String(i));
            }}
            onDragOver={(e) => {
              if (drag === null) return;
              e.preventDefault();
              setOver(i);
            }}
            onDragEnd={() => {
              setDrag(null);
              setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (drag !== null && drag !== i) void files.editPages([{ op: "move", from: drag, to: i }]).then(() => ui.getState().setPage(i));
              setDrag(null);
              setOver(null);
            }}
          >
            <button className="thumb-btn" onClick={() => ui.getState().setPage(i)} aria-label={`Page ${i + 1}`} data-testid="page-thumb">
              <Thumb pdf={pdf} index={i} />
            </button>
            <div className="thumb-foot">
              <span>
                {i + 1}
                {sheets.get(i) && <span className="muted"> · {sheets.get(i)!.number}</span>}
              </span>
              <Menu label={`Page ${i + 1} options`} button={<MoreIcon />} align="right" testId={`page-menu-${i}`}>
                {(close) => (
                  <>
                    <MenuItem onSelect={() => (close(), void files.editPages([{ op: "rotate", page: i, delta: 90 }]))} testId="rotate-right">
                      Rotate right
                    </MenuItem>
                    <MenuItem onSelect={() => (close(), void files.editPages([{ op: "rotate", page: i, delta: -90 }]))}>Rotate left</MenuItem>
                    <MenuSeparator />
                    <MenuItem onSelect={() => (close(), void files.editPages([{ op: "move", from: i, to: i - 1 }]).then(() => ui.getState().setPage(i - 1)))} disabled={i === 0}>
                      Move up
                    </MenuItem>
                    <MenuItem
                      onSelect={() => (close(), void files.editPages([{ op: "move", from: i, to: i + 1 }]).then(() => ui.getState().setPage(i + 1)))}
                      disabled={i === numPages - 1}
                    >
                      Move down
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem
                      onSelect={() => {
                        close();
                        void pdf.getPage(i).then((p) => {
                          const portrait = p.width <= p.height;
                          // Same size as this page (in unrotated points).
                          const [w, h] = rotatedSize(p) ?? [portrait ? 595 : 842, portrait ? 842 : 595];
                          void files.editPages([{ op: "insertBlank", at: i + 1, width: w, height: h }]);
                        });
                      }}
                      testId="insert-blank"
                    >
                      Insert blank page after
                    </MenuItem>
                    <MenuItem onSelect={() => (close(), files.insertPdf(i))}>Insert pages from PDF after…</MenuItem>
                    <MenuItem onSelect={() => (close(), files.extract([i]))}>Extract this page…</MenuItem>
                    <MenuSeparator />
                    <MenuItem onSelect={() => (close(), del(i))} danger testId="delete-page">
                      Delete page
                    </MenuItem>
                  </>
                )}
              </Menu>
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}

/** Unrotated page size: view size swapped back when the page is turned 90°/270°. */
function rotatedSize(p: { width: number; height: number; viewTransform: readonly number[] }): [number, number] | null {
  const [a, b] = p.viewTransform;
  const quarter = Math.abs(a ?? 0) < 1e-6 && Math.abs(b ?? 0) > 1e-6;
  return quarter ? [p.height, p.width] : [p.width, p.height];
}

// ── lazy thumbnail rendering ─────────────────────────────────────────────────
let queue: Promise<void> = Promise.resolve();

const Thumb = memo(function Thumb({ pdf, index }: { pdf: PdfDocumentHandle; index: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [aspect, setAspect] = useState(1.41);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let cancelled = false;
    let job: { cancel(): void } | null = null;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        queue = queue.then(async () => {
          if (cancelled) return;
          const page = await pdf.getPage(index);
          if (cancelled) return;
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const scale = (THUMB_W * dpr) / page.width;
          setAspect(page.height / page.width);
          canvas.width = Math.round(page.width * scale);
          canvas.height = Math.round(page.height * scale);
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const r = page.render(canvas, { scale, offsetX: 0, offsetY: 0 });
          job = r;
          await r.promise.catch(() => {});
        });
      },
      { rootMargin: "200px" },
    );
    io.observe(canvas);
    return () => {
      cancelled = true;
      job?.cancel();
      io.disconnect();
    };
  }, [pdf, index]);
  return <canvas ref={ref} className="thumb" style={{ width: THUMB_W, height: THUMB_W * aspect }} />;
});
