import { useEffect, useRef } from "react";
import { ChevronDown, CloseIcon, SearchIcon } from "../viewer/ui/icons";
import { useUi, useWorkspace } from "./WorkspaceContext";

/** Ctrl+F: find text across every page (searched page by page, off the UI thread). */
export function SearchBar() {
  const open = useUi((s) => s.search !== null);
  if (!open) return null;
  return <Bar />;
}

function Bar() {
  const { ui, text, viewerRef } = useWorkspace();
  const search = useUi((s) => s.search)!;
  const numPages = useUi((s) => s.numPages);
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => input.current?.focus(), []);

  // Debounced search; results stream in as pages complete.
  useEffect(() => {
    abort.current?.abort();
    const q = search.query.trim();
    if (!q) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    const t = setTimeout(() => {
      const from = ui.getState().pageIndex;
      void text.search(
        q,
        from,
        (hits, done) => {
          if (ctrl.signal.aborted) return;
          const cur = ui.getState().search;
          if (!cur || cur.query.trim() !== q) return;
          // Hits arrive in page order starting at the current page; keep them sorted by page.
          const sorted = [...hits].sort((a, b) => a.page - b.page);
          let active = cur.active;
          if (active < 0 && sorted.length) {
            active = Math.max(0, sorted.findIndex((h) => h.page >= from));
            const h = sorted[active]!;
            viewerRef.current?.showHit(h.page, h.quads[0]!);
          }
          ui.getState().setSearch({ ...cur, hits: sorted, active, done });
        },
        ctrl.signal,
      );
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [search.query, text, ui, viewerRef]);

  const go = (delta: number) => {
    const s = ui.getState().search;
    if (!s?.hits.length) return;
    const active = (s.active + delta + s.hits.length) % s.hits.length;
    ui.getState().setSearch({ ...s, active });
    const h = s.hits[active]!;
    viewerRef.current?.showHit(h.page, h.quads[0]!);
  };
  const close = () => {
    abort.current?.abort();
    ui.getState().setSearch(null);
  };
  const searching = search.query.trim() && search.done < numPages;

  return (
    <div className="searchbar glass" role="search" data-testid="searchbar">
      <SearchIcon />
      <input
        ref={input}
        value={search.query}
        placeholder="Find in document"
        onChange={(e) => ui.getState().setSearch({ query: e.target.value, hits: [], active: -1, done: 0 })}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            go(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            close();
          }
        }}
        aria-label="Find text"
        data-testid="search-input"
      />
      <span className="muted small search-count" data-testid="search-count">
        {!search.query.trim() ? "" : search.hits.length ? `${search.active + 1} of ${search.hits.length}${searching ? "…" : ""}` : searching ? "Searching…" : "No matches"}
      </span>
      <button className="icon-btn flip" onClick={() => go(-1)} aria-label="Previous match" disabled={!search.hits.length}>
        <ChevronDown />
      </button>
      <button className="icon-btn" onClick={() => go(1)} aria-label="Next match" disabled={!search.hits.length}>
        <ChevronDown />
      </button>
      <button className="icon-btn" onClick={close} aria-label="Close find">
        <CloseIcon />
      </button>
    </div>
  );
}
