import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { useStore } from "zustand";
import { confirm } from "../app/confirm";
import type { DocumentSession } from "../app/documentSession";
import type { FileActions } from "../commands/types";
import { TooltipProvider } from "../components/ui/tooltip";
import { COLLAB_URL } from "../config";
import { setWindowTitle, type OpenedFile, type SaveOutcome } from "../platform/files";
import { createUiStore } from "../state/uiStore";
import { useDirty } from "../viewer/model/store";
import { PdfViewer } from "../viewer/PdfViewer";
import { TextIndex } from "../viewer/text/textIndex";
import { toolDef } from "../viewer/tools";
import type { ViewerController } from "../viewer/ViewerController";
import { BatchLinkFlow } from "./BatchLinkFlow";
import { CalibrationFlow } from "./CalibrationFlow";
import { CommandPalette } from "./CommandPalette";
import { ExtractDialog, SettingsDialog } from "./Dialogs";
import { FlattenDialog } from "./FlattenDialog";
import { MarkupsList } from "./markups/MarkupsList";
import { Notice } from "./Notice";
import { PagesPanel } from "./PagesPanel";
import { RevisionBar, useRevisionLoader } from "./RevisionBar";
import { RightPanel } from "./RightPanel";
import { RoomDetectFlow } from "./RoomDetectFlow";
import { SearchBar } from "./SearchBar";
import { SignatureDialog } from "./SignatureDialog";
import { TextEditOverlay } from "./TextEditOverlay";
import { ToolStrip } from "./ToolStrip";
import { TopBar } from "./TopBar";
import { useGlobalHotkeys } from "./useGlobalHotkeys";
import { useUi, useWorkspace, WorkspaceProvider, type Workspace as WorkspaceValue } from "./WorkspaceContext";

interface Props {
  ds: DocumentSession;
  openFile(): void;
  closeFile(): void;
  pickFiles(multiple: boolean): Promise<OpenedFile[] | null>;
  signOut(): void;
}

/**
 * Full-screen shell for one open document.
 *
 *   ┌──────────────────────────────────────────────────────────────┐
 *   │ [☰ name •] [‹ 3 / 12 ›]        [🔍] [▦ pages] [⚙ properties] │  ← TopBar
 *   │ ┌Pages┐                                         ┌Properties┐ │
 *   │ │ ▭ 1 │      PdfViewer (canvas, 100% × 100%)    │Inspector │ │
 *   │ │ ▭ 2 │                                         │Tool Chest│ │
 *   │ └─────┘                                         └──────────┘ │
 *   │       [↖ Select │ 🖍 ✎ T 🗨 ✍ │ ▭ ◯ ☁ ↗ ⌇ │ 📏 │ 1:100 │ 64%]   │  ← ToolStrip
 *   └──────────────────────────────────────────────────────────────┘
 */
export function Workspace({ ds, openFile, closeFile, pickFiles, signOut }: Props) {
  const pdf = useStore(ds.state, (s) => s.pdf);
  const fileName = useStore(ds.state, (s) => s.name);
  const [ui] = useState(() => createUiStore(pdf.numPages));
  const viewerRef = useRef<ViewerController | null>(null);
  const revisionRef = useRef<{ pick(): void; close(): void } | null>(null);
  const text = useMemo(() => new TextIndex(pdf), [pdf]);
  useEffect(() => () => text.dispose(), [text]);
  const dirty = useDirty(ds.doc);

  // Pages edited / annotations lifted out → a new pdf.js document with maybe a new page count.
  useEffect(() => {
    if (ui.getState().numPages !== pdf.numPages) ui.getState().setNumPages(pdf.numPages);
  }, [pdf, ui]);

  useEffect(() => void setWindowTitle(`${dirty ? "• " : ""}${fileName} — AECO PDF`), [dirty, fileName]);

  const files = useMemo<FileActions>(() => {
    const report = (out: SaveOutcome, what: string) => {
      if (out.kind === "saved") ui.getState().notify(`${what} ${out.ref.name}`);
      else if (out.kind === "shared") ui.getState().notify(`${what.replace(/d$/, "d")} — check your downloads / share sheet`);
    };
    const fail = (e: unknown) => ui.getState().notify(`${(e as Error).message}`, "warn");
    return {
      save: (saveAs) => void ds.save(saveAs).then((o) => report(o, "Saved"), fail),
      close: closeFile,
      insertPdf: (after) =>
        void pickFiles(true).then(async (picked) => {
          if (!picked?.length) return;
          const at = after + 1;
          await ds.editPages(
            picked.map((_, i) => ({ op: "insertPdf" as const, at, source: picked.length - 1 - i })),
            picked.map((f) => f.bytes),
          );
          ui.getState().setPage(at);
          ui.getState().notify(`Inserted ${picked.map((f) => f.name).join(", ")}`);
        }, fail),
      extract: (pages) => void ds.extract(pages).then((o) => report(o, "Saved"), fail),
      editPages: async (ops, confirmText) => {
        if (confirmText) {
          const ok = await confirm({ title: confirmText, body: "Page edits can't be undone with Ctrl+Z — but nothing changes on disk until you Save.", buttons: [{ id: "cancel", label: "Cancel" }, { id: "ok", label: "Continue", danger: true }] });
          if (ok !== "ok") return;
        }
        await ds.editPages(ops).catch(fail);
      },
      print: () =>
        void ds
          .render()
          .then((bytes) => printPdf(bytes))
          .catch(fail),
    };
  }, [ds, ui, closeFile, pickFiles]);

  const value = useMemo<WorkspaceValue>(
    () => ({
      pdf,
      fileName,
      ds,
      doc: ds.doc,
      ui,
      session: ds.session,
      text,
      viewerRef,
      files,
      pickFiles,
      openFile,
      signOut,
      compareRevision: () => revisionRef.current?.pick(),
      closeRevision: () => revisionRef.current?.close(),
    }),
    [pdf, fileName, ds, ui, text, files, pickFiles, openFile, signOut],
  );

  // Broadcast "what am I doing" next to my cursor (live reviews).
  useEffect(() => {
    const { session, doc } = ds;
    const publish = () => {
      const { activeTool, activePresetId } = ui.getState();
      const preset = activePresetId ? doc.preset(activePresetId) : undefined;
      session.presence.setTool(activeTool === "pan" ? null : (preset?.name ?? toolDef(activeTool).label));
    };
    publish();
    return ui.subscribe((s, prev) => {
      if (s.activeTool !== prev.activeTool || s.activePresetId !== prev.activePresetId) publish();
      if (s.selection !== prev.selection) session.presence.setSelection(s.selection);
    });
  }, [ui, ds]);

  return (
    <WorkspaceProvider value={value}>
      <TooltipProvider delayDuration={500} skipDelayDuration={200}>
        <Layout>
          <PdfViewer />
          <TextEditOverlay />
          <TopBar live={!!COLLAB_URL} />
          <PagesPanel />
          <RightPanel />
          <SearchBar />
          <Notice />
          <BusyPill />
          <MarkupsList />
          <RevisionHost bind={revisionRef} />
          <ToolStrip />
          <CommandPalette />
          <CalibrationFlow />
          <RoomDetectFlow />
          <BatchLinkFlow />
          <FlattenDialog />
          <SignatureDialog />
          <SettingsDialog />
          <ExtractDialog />
          <Hotkeys />
        </Layout>
      </TooltipProvider>
    </WorkspaceProvider>
  );
}

/** Publishes the bottom panel height as --bottom so the stage, HUD and side panel make room. */
function Layout({ children }: { children: ReactNode }) {
  const bottom = useUi((s) => (s.markupsOpen ? s.markupsHeight : 0));
  const pages = useUi((s) => s.pagesOpen);
  return (
    <main className={pages ? "workspace pages-open" : "workspace"} style={{ "--bottom": `${bottom}px` } as CSSProperties}>
      {children}
    </main>
  );
}

function BusyPill() {
  const { ds } = useWorkspace();
  const busy = useSyncExternalStore(ds.state.subscribe, () => ds.state.getState().busy ?? (ds.state.getState().importing ? "Reading markups in this PDF…" : null));
  if (!busy) return null;
  return (
    <div className="task-pill glass" role="status" data-testid="busy">
      <span className="spinner" aria-hidden />
      <span>{busy}</span>
    </div>
  );
}

function RevisionHost({ bind }: { bind: { current: { pick(): void; close(): void } | null } }) {
  const { element, pick, close } = useRevisionLoader();
  bind.current = { pick, close };
  return (
    <>
      {element}
      <RevisionBar onClose={close} />
    </>
  );
}

function Hotkeys() {
  useGlobalHotkeys();
  return null;
}

/** Print: the saved PDF (with markups) in a hidden frame → the browser / WebView print dialog. */
function printPdf(bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, "_blank");
    }
    setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };
  document.body.appendChild(frame);
}
