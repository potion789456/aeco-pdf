import { createContext, useCallback, useContext, type RefObject } from "react";
import type { DocumentSession } from "../app/documentSession";
import type { CollabSession } from "../collab/session";
import type { Command, CommandContext, FileActions } from "../commands/types";
import type { OpenedFile } from "../platform/files";
import { useUiStore, type UiState, type UiStore } from "../state/uiStore";
import type { DocStore } from "../viewer/model/store";
import type { PdfDocumentHandle } from "../viewer/pdf/engine";
import type { TextIndex } from "../viewer/text/textIndex";
import type { ViewerController } from "../viewer/ViewerController";

/** Everything the shell's components need, for one open document. */
export interface Workspace {
  pdf: PdfDocumentHandle;
  fileName: string;
  ds: DocumentSession;
  doc: DocStore; // shared (Yjs)
  ui: UiStore; // local (zustand)
  session: CollabSession; // network + presence
  text: TextIndex;
  viewerRef: RefObject<ViewerController | null>;
  files: FileActions;
  pickFiles(multiple: boolean): Promise<OpenedFile[] | null>;
  openFile(): void;
  signOut(): void;
  compareRevision(): void;
  closeRevision(): void;
}

const WorkspaceCtx = createContext<Workspace | null>(null);
export const WorkspaceProvider = WorkspaceCtx.Provider;

export function useWorkspace(): Workspace {
  const ws = useContext<Workspace | null>(WorkspaceCtx);
  if (!ws) throw new Error("useWorkspace must be used inside <Workspace>");
  return ws;
}

export function useUi<T>(selector: (s: UiState) => T): T {
  return useUiStore(useWorkspace().ui, selector);
}

/** Stable getter for the command context (reads the live controller ref). */
export function useCommandContext(): () => CommandContext {
  const { ui, doc, viewerRef, openFile, signOut, session, compareRevision, closeRevision, files } = useWorkspace();
  return useCallback(
    () => ({ ui, doc, session, viewer: viewerRef.current, openFile, signOut, compareRevision, closeRevision, files }),
    [ui, doc, session, viewerRef, openFile, signOut, compareRevision, closeRevision, files],
  );
}

export function isEnabled(cmd: Command, ctx: CommandContext) {
  return !cmd.enabled || cmd.enabled(ctx);
}
