import type { CollabSession } from "../collab/session";
import type { PageOp } from "../pdf/pages";
import type { DocStore } from "../viewer/model/store";
import type { UiStore } from "../state/uiStore";
import type { ToolId } from "../viewer/tools/types";
import type { ViewerController } from "../viewer/ViewerController";

/** Everything a command may touch. Commands never import React. */
export interface CommandContext {
  ui: UiStore;
  doc: DocStore;
  viewer: ViewerController | null;
  session: CollabSession;
  openFile(): void;
  signOut(): void;
  compareRevision(): void;
  closeRevision(): void;
  files: FileActions;
}

/** File-level actions (implemented by the Workspace on top of the DocumentSession). */
export interface FileActions {
  save(saveAs?: boolean): void;
  close(): void;
  /** Insert pages from other PDFs after page `after` (−1 = at the start). */
  insertPdf(after: number): void;
  extract(pages: number[]): void;
  editPages(ops: PageOp[], confirmText?: string): Promise<void>;
  print(): void;
}

export type CommandGroup = "File" | "Tools" | "Tool Chest" | "Selection" | "View" | "Navigate" | "Pages" | "Edit" | "Takeoff" | "Document";

export interface Command {
  id: string;
  title: string;
  group: CommandGroup;
  /** Primary combo (shown in the palette) and extra aliases. See ./shortcuts.ts */
  shortcut?: string;
  aliases?: string[];
  keywords?: string[];
  /** Renders the tool icon in the palette. */
  toolId?: ToolId;
  /** Renders the preset swatch in the palette. */
  presetId?: string;
  /** Hotkey-only; not listed in the palette. */
  hidden?: boolean;
  /** Still fires while a modal (palette/dialog) is open. */
  allowInModal?: boolean;
  /** Still fires while typing in a text field (Save, Print, Find…). */
  whileTyping?: boolean;
  enabled?(ctx: CommandContext): boolean;
  /** Shows a check mark in the palette (active tool / preset). */
  isActive?(ctx: CommandContext): boolean;
  run(ctx: CommandContext): void;
}
