import type { Point } from "../geometry";
import type { DocStore } from "../model/store";
import type { Line } from "../../links/sheetRefs";
import type { DrawableType, Markup, MarkupStyle, PresetId } from "../model/types";

/** Every drawable markup kind is a tool; plus selection, measuring helpers and text-markup variants. */
export type ToolId = "pan" | DrawableType | "strikeout" | "underline" | "signature" | "calibrate" | "room";

export interface PointerInfo {
  pdf: Point; // PDF user space
  screen: Point; // CSS px relative to the viewer
  shift: boolean;
  /** Alt/Option: with the Select tool, selects a hyperlink instead of following it. */
  alt: boolean;
  /** 1 for a single click, 2 for the second press of a double-click. */
  clicks: number;
}

/** Fields every new markup gets, resolved from the active tool / preset. */
export interface MarkupStamp {
  id: string;
  page: number;
  author: string;
  createdAt: number;
  style: MarkupStyle;
  subject?: string;
  presetId?: PresetId;
}

export interface ToolContext {
  page: number;
  store: DocStore;
  /** Style + provenance for a new markup (preset-aware). Pass draft=true for previews. */
  stamp(draft?: boolean): MarkupStamp;
  /** Map a PDF-space point to screen px (for pixel thresholds). */
  toScreen(p: Point): Point;
  /** Map a screen point (CSS px in the stage) back to PDF space. */
  toPdf(p: Point): Point;
  /** Ask the overlay to repaint (drafts changed). */
  invalidate(): void;
  /** Calibrate tool finished picking two points → open the scale dialog. */
  requestCalibration(a: Point, b: Point): void;
  /** Room tool clicked inside a room → the shell asks the vision service to trace it. */
  requestRoom(p: Point): void;
  /** Text lines of the current page with per-character positions (null while still loading / no text). */
  textLines(): Line[] | null;
  /** Open the inline editor for a text box / note. */
  editText(id: string): void;
  /** Select a markup with the Select tool (e.g. a note right after placing it). */
  selectAfterCreate(id: string): void;
  /** My saved signature strokes, normalised to a 1-unit-high box (null = none yet). */
  signature(): Point[][] | null;
  requestSignature(): void;
}

/** Ephemeral, local-only geometry shown while a tool is mid-gesture. */
export type Draft = { kind: "markup"; markup: Markup } | { kind: "calibration"; a: Point; b: Point };

/**
 * Tools are small imperative state machines, not React components: pointer
 * moves must not trigger React renders. A Tool Chest preset is just
 * (tool kind + saved style) — the tool reads its style from ctx.stamp().
 */
export interface Tool {
  readonly id: ToolId;
  readonly cursor: string;
  down?(p: PointerInfo, ctx: ToolContext): void;
  move?(p: PointerInfo, ctx: ToolContext): void;
  up?(p: PointerInfo, ctx: ToolContext): void;
  /** Keys while the canvas has focus (e.g. Enter to finish a polyline). Return true if handled. */
  key?(e: KeyboardEvent, ctx: ToolContext): boolean;
  /** True while a gesture is in progress (Esc cancels it instead of dropping the tool). */
  hasPending(): boolean;
  cancel(): void;
  draft(ctx: ToolContext): Draft | null;
}
