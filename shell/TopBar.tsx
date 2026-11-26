import { useEffect, useState } from "react";
import { Kbd } from "../components/ui/kbd";
import { Menu, MenuItem, MenuSeparator } from "../components/ui/menu";
import { Tooltip } from "../components/ui/tooltip";
import { canSaveInPlace } from "../platform/files";
import { useDirty, useDocVersion, useSheetIndex } from "../viewer/model/store";
import { ChevronLeft, ChevronRight, ListIcon, MenuIcon, PagesIcon, RedoIcon, SaveIcon, SearchIcon, SlidersIcon, UndoIcon } from "../viewer/ui/icons";
import { PresenceBar } from "./PresenceBar";
import { useUi, useWorkspace } from "./WorkspaceContext";

/**
 * Top bar: file menu + name (• when unsaved), page navigation, and the
 * handful of buttons a touch user needs without a keyboard. Everything else
 * is in ⌘K.
 */
export function TopBar({ live }: { live: boolean }) {
  const { ui, doc, files, fileName, viewerRef, openFile } = useWorkspace();
  useDocVersion(doc); // undo/redo enabled states
  const dirty = useDirty(doc);
  const page = useUi((s) => s.pageIndex);
  const numPages = useUi((s) => s.numPages);
  const back = useUi((s) => s.navStack[s.navStack.length - 1]);
  const pagesOpen = useUi((s) => s.pagesOpen);
  const panelOpen = useUi((s) => s.panelOpen);
  const markupsOpen = useUi((s) => s.markupsOpen);
  const sheets = useSheetIndex(doc);
  const sheet = sheets.get(page);
  const backSheet = back ? (sheets.get(back.page)?.number ?? `page ${back.page + 1}`) : null;
  const [pageText, setPageText] = useState(String(page + 1));
  useEffect(() => setPageText(String(page + 1)), [page]);
  const s = ui.getState;

  return (
    <header className="topbar" data-testid="topbar">
      <div className="tb-left glass">
        <Menu label="File" button={<MenuIcon />} testId="file-menu">
          {(close) => (
            <>
              <MenuItem onSelect={() => (close(), openFile())} shortcut={<Kbd combo="mod+o" subtle />}>
                Open…
              </MenuItem>
              <MenuItem onSelect={() => (close(), files.save(false))} shortcut={<Kbd combo="mod+s" subtle />} testId="menu-save">
                {canSaveInPlace ? "Save" : "Save / Share…"}
              </MenuItem>
              {canSaveInPlace && (
                <MenuItem onSelect={() => (close(), files.save(true))} shortcut={<Kbd combo="mod+shift+s" subtle />}>
                  Save As…
                </MenuItem>
              )}
              <MenuItem onSelect={() => (close(), s().openFlatten())} shortcut={<Kbd combo="mod+shift+e" subtle />}>
                Export Flattened PDF…
              </MenuItem>
              <MenuItem onSelect={() => (close(), files.print())} shortcut={<Kbd combo="mod+p" subtle />}>
                Print…
              </MenuItem>
              <MenuSeparator />
              <MenuItem onSelect={() => (close(), files.insertPdf(page))}>Insert Pages from PDF…</MenuItem>
              <MenuItem onSelect={() => (close(), s().openModal({ kind: "extract" }))}>Extract Pages…</MenuItem>
              <MenuSeparator />
              <MenuItem onSelect={() => (close(), s().openModal({ kind: "settings" }))}>Settings…</MenuItem>
              <MenuItem onSelect={() => (close(), s().openPalette())} shortcut={<Kbd combo="mod+k" subtle />}>
                All Commands…
              </MenuItem>
              <MenuSeparator />
              <MenuItem onSelect={() => (close(), files.close())} testId="menu-close">
                Close File
              </MenuItem>
            </>
          )}
        </Menu>
        <span className="tb-file" title={fileName}>
          {dirty && <span className="dirty-dot" aria-label="Unsaved changes" data-testid="dirty" />}
          <span className="doc-name">{fileName}</span>
          {sheet && (
            <span className="doc-sheet" title={sheet.title ?? `Sheet ${sheet.number}`} data-testid="sheet-number">
              {sheet.number}
            </span>
          )}
        </span>
        <Tooltip label="Save" shortcut="mod+s" side="bottom">
          <button className="icon-btn tb-save" onClick={() => files.save(false)} aria-label="Save" data-testid="save">
            <SaveIcon />
          </button>
        </Tooltip>
      </div>

      {backSheet && (
        <Tooltip label="Back to where you were" shortcut="alt+arrowleft" side="bottom">
          <button className="back-chip glass" onClick={() => viewerRef.current?.goBack()} data-testid="nav-back">
            ← {backSheet}
          </button>
        </Tooltip>
      )}

      <div className="tb-pages glass">
        <button className="icon-btn" onClick={() => s().setPage(page - 1)} disabled={page === 0} aria-label="Previous page">
          <ChevronLeft />
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const n = parseInt(pageText, 10);
            if (n >= 1 && n <= numPages) s().setPage(n - 1);
            else setPageText(String(page + 1));
            (document.activeElement as HTMLElement | null)?.blur();
          }}
        >
          <input
            className="page-input"
            value={pageText}
            inputMode="numeric"
            onChange={(e) => setPageText(e.target.value)}
            onFocus={(e) => e.target.select()}
            aria-label="Page number"
            data-testid="page"
          />
        </form>
        <span className="muted page-total">/ {numPages}</span>
        <button className="icon-btn" onClick={() => s().setPage(page + 1)} disabled={page >= numPages - 1} aria-label="Next page">
          <ChevronRight />
        </button>
      </div>

      <div className="tb-right glass">
        <span className="tb-hide-narrow">
          <Tooltip label="Undo" shortcut="mod+z" side="bottom">
            <button className="icon-btn" onClick={() => doc.undo()} disabled={!doc.canUndo()} aria-label="Undo" data-testid="undo">
              <UndoIcon />
            </button>
          </Tooltip>
          <Tooltip label="Redo" shortcut="mod+shift+z" side="bottom">
            <button className="icon-btn" onClick={() => doc.redo()} disabled={!doc.canRedo()} aria-label="Redo">
              <RedoIcon />
            </button>
          </Tooltip>
          <span className="tb-divider" />
        </span>
        <Tooltip label="Find text" shortcut="mod+f" side="bottom">
          <button className="icon-btn" onClick={() => s().setSearch(s().search ?? { query: "", hits: [], active: -1, done: 0 })} aria-label="Find" data-testid="search-toggle">
            <SearchIcon />
          </button>
        </Tooltip>
        <Tooltip label="Pages" shortcut="mod+shift+p" side="bottom">
          <button className="icon-btn" aria-pressed={pagesOpen} onClick={() => s().togglePages()} aria-label="Pages" data-testid="pages-toggle">
            <PagesIcon />
          </button>
        </Tooltip>
        <Tooltip label="Markups list" shortcut="shift+m" side="bottom">
          <button className="icon-btn" aria-pressed={markupsOpen} onClick={() => s().toggleMarkups()} aria-label="Markups list" data-testid="markups-toggle">
            <ListIcon />
          </button>
        </Tooltip>
        <Tooltip label="Properties & Tool Chest" shortcut="t" side="bottom">
          <button className="icon-btn" aria-pressed={panelOpen} onClick={() => s().togglePanel()} aria-label="Properties" data-testid="chest-toggle">
            <SlidersIcon />
          </button>
        </Tooltip>
        {live && <PresenceBar />}
      </div>
    </header>
  );
}
