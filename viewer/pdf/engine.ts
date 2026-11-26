import type { PackedText, SheetHints } from "../../links/sheetRefs";
import type { Matrix } from "../geometry";

/**
 * Rendering-engine abstraction.
 *
 * Phase 1 ships a pdf.js implementation (./pdfjsEngine.ts). The rest of the app
 * only talks to these interfaces, so swapping in a PDFium/MuPDF WASM tile
 * renderer (Phase 2) — or native PDFium via Tauri — touches nothing else.
 */
export type PdfSource =
  | { kind: "url"; url: string } // streamed with HTTP range requests
  | { kind: "data"; data: Uint8Array; name?: string }; // local file / drag-drop

export interface RenderRequest {
  /** device px per PDF point (= camera.zoom × devicePixelRatio) */
  scale: number;
  /** device-px offset of the page's view-space origin inside the target canvas */
  offsetX: number;
  offsetY: number;
}

export interface RenderJob {
  promise: Promise<void>;
  cancel(): void;
}

export interface PdfPageHandle {
  readonly index: number;
  /** Size in points after page rotation ("view space"). */
  readonly width: number;
  readonly height: number;
  /** PDF user space (y-up) → view space (y-down, rotated), at scale 1. */
  readonly viewTransform: Matrix;
  render(canvas: HTMLCanvasElement, req: RenderRequest): RenderJob;
  /**
   * The page's text runs in PDF user space, packed for postMessage (Batch Link).
   * Content-stream parsing happens in the engine's own worker.
   */
  getText(): Promise<PackedText>;
  /** Free decoded resources (fonts, images, operator lists) held for this page. */
  release(): void;
}

export interface PdfDocumentHandle {
  readonly numPages: number;
  getPage(index: number): Promise<PdfPageHandle>;
  /** Page labels + bookmarks that name sheets (for the sheet index). */
  getSheetHints(): Promise<SheetHints>;
  /** True if the file holds annotations we can turn into editable markups (or data we saved). */
  hasEditableAnnotations(): Promise<boolean>;
  destroy(): Promise<void>;
}

export type LoadProgress = (loaded: number, total: number) => void;

export class RenderCancelled extends Error {
  constructor() {
    super("render cancelled");
  }
}
