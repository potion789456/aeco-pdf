import type { Point } from "../geometry";

/**
 * All markup geometry is stored in PDF USER SPACE (points, y-up, unrotated).
 * That's zoom/rotation independent, identical for every collaborator, and maps
 * 1:1 onto PDF annotation /Rect & /Vertices when we export back to PDF.
 */
export type MarkupId = string;
export type PresetId = string;

export type LineDash = "solid" | "dashed" | "dotted";

export interface MarkupStyle {
  /** Stroke colour, #rrggbb. */
  stroke: string;
  /** Fill colour, #rrggbb, or null for no fill. */
  fill: string | null;
  /** 0..1, applied to the fill only (e.g. 0.2 for a 20% tint). */
  fillOpacity?: number;
  /** Line width in PDF points (1 pt = 0.3528 mm on the plotted sheet). Scales with zoom, like ink. */
  width: number;
  /** 0..1, applied to the whole markup. */
  opacity: number;
  dash?: LineDash;
  /** Arrowhead at the end of open polylines / lines (egress paths, circulation, arrows). */
  arrow?: boolean;
  /** Arrowhead at the start of a line. */
  arrowStart?: boolean;
  /** Text size in points (text boxes). */
  fontSize?: number;
}

interface MarkupBase {
  id: MarkupId;
  page: number;
  author: string;
  createdAt: number;
  style: MarkupStyle;
  /** Bluebeam-style "subject": the preset name this markup was drawn with. */
  subject?: string;
  presetId?: PresetId;
  /** Free-text label (Markups List "Label" column), e.g. "Hotel L3 — Zone B". */
  label?: string;
  /** Values of custom columns, keyed by column id (each stored as its own Yjs key → field-level merge). */
  fields?: Record<string, string | number>;
  /** Provenance for machine-generated markups (AI detection / room tracing / batch links). */
  origin?: MarkupOrigin;
  /** Punch-list workflow state. Missing = "none". Last-writer-wins (Yjs map key). */
  status?: MarkupStatus;
  /**
   * Status changes, oldest first. Stored as one Yjs key per event ("h:<eventId>"),
   * so two people changing status at the same moment BOTH land in the history —
   * see store.ts for why this isn't a nested Y.Array.
   */
  history?: StatusEvent[];
}

export const MARKUP_STATUSES = ["none", "accepted", "rejected", "completed", "void"] as const;
export type MarkupStatus = (typeof MARKUP_STATUSES)[number];

export const STATUS_META: Record<MarkupStatus, { label: string; color: string; /** Excluded from Flatten & Export. */ excludeOnExport: boolean }> = {
  none: { label: "None", color: "#94a3b8", excludeOnExport: false },
  accepted: { label: "Accepted", color: "#2563eb", excludeOnExport: false },
  rejected: { label: "Rejected", color: "#dc2626", excludeOnExport: true },
  completed: { label: "Completed", color: "#16a34a", excludeOnExport: false },
  void: { label: "Void", color: "#64748b", excludeOnExport: true },
};

/** Flatten & Export leaves out Rejected and Void markups. */
export const isExported = (m: { status?: MarkupStatus }) => !STATUS_META[m.status ?? "none"].excludeOnExport;

/** "Ben marked as Accepted on 28 Sep 2026" — appended on every status change. */
export interface StatusEvent {
  id: string;
  by: string;
  from: MarkupStatus;
  to: MarkupStatus;
  at: number;
}

export interface MarkupOrigin {
  kind: "ai-detect" | "ai-room" | "template" | "auto-link" | "import";
  /** Model id or algorithm, e.g. "claude-sonnet-5", "template", "floodfill". */
  engine: string;
  /** What was asked for, e.g. "doors". */
  query?: string;
  confidence?: number;
  /** Groups everything one run created (select / delete a whole run). */
  runId: string;
  requestedBy: string;
}

export interface RectMarkup extends MarkupBase {
  type: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Revision cloud — rectangle outline drawn as scallops. */
export interface CloudMarkup extends MarkupBase {
  type: "cloud";
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LengthMarkup extends MarkupBase {
  type: "length";
  a: Point;
  b: Point;
}

/** Open path (egress route, circulation loop) or closed polygon (containment zone). */
export interface PolylineMarkup extends MarkupBase {
  type: "polyline";
  points: Point[];
  closed: boolean;
}

/** Ellipse inscribed in its box (PDF /Circle). */
export interface EllipseMarkup extends MarkupBase {
  type: "ellipse";
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Straight line or arrow (PDF /Line). Arrowheads come from style.arrow / style.arrowStart. */
export interface LineMarkup extends MarkupBase {
  type: "line";
  a: Point;
  b: Point;
}

/** Freehand pen strokes (PDF /Ink). Placed signatures are ink too. */
export interface InkMarkup extends MarkupBase {
  type: "ink";
  paths: Point[][];
  /** Highlighter pen: drawn with a multiply blend so the drawing shows through. */
  highlighter?: boolean;
}

export type TextMarkupVariant = "highlight" | "strikeout" | "underline";

/** Highlight / strike-out / underline over PDF text (PDF /Highlight, /StrikeOut, /Underline). */
export interface HighlightMarkup extends MarkupBase {
  type: "highlight";
  variant: TextMarkupVariant;
  /** One quad per text line: start-bottom, end-bottom, end-top, start-top (text direction). */
  quads: Point[][];
  /** The text that was marked up (for the Markups List and search). */
  content?: string;
}

/** Text box (PDF /FreeText). Text colour = style.stroke; background = style.fill; border = style.width. */
export interface TextBoxMarkup extends MarkupBase {
  type: "text";
  x: number;
  y: number;
  w: number;
  h: number;
  content: string;
}

/** Sticky note (PDF /Text). x, y = bottom-left of its icon. */
export interface NoteMarkup extends MarkupBase {
  type: "note";
  x: number;
  y: number;
  content: string;
}

/** Size of a sticky-note icon on the sheet (pt). */
export const NOTE_SIZE = 20;

/**
 * An invisible, clickable region over a sheet reference ("A-101", "4/M-200",
 * "See Sheet 03"). Created by Batch Link; clicking it with the Select tool
 * jumps to the target sheet. Style opacity is 0 — it only shows on hover,
 * when selected, or with "Show Hyperlinks" on. Flatten & Export writes it as a
 * native PDF /Link annotation, so the exported set stays clickable.
 */
export interface HyperlinkMarkup extends MarkupBase {
  type: "hyperlink";
  /** Four corners in PDF space: start-bottom, end-bottom, end-top, start-top (text direction). */
  quad: Point[];
  target: LinkTarget;
  /** The text that was matched, e.g. "4/M-200". */
  text: string;
}

export interface LinkTarget {
  /** 0-based page index the link opens. */
  page: number;
  /** Sheet number as referenced, e.g. "M-200". */
  sheet: string;
  /** Detail / section number on that sheet, e.g. "4" in "4/M-200". */
  detail?: string;
}

export type Markup =
  | RectMarkup
  | CloudMarkup
  | LengthMarkup
  | PolylineMarkup
  | EllipseMarkup
  | LineMarkup
  | InkMarkup
  | HighlightMarkup
  | TextBoxMarkup
  | NoteMarkup
  | HyperlinkMarkup;
export type MarkupType = Markup["type"];
/** Markup kinds you draw with a tool / Tool Chest preset (hyperlinks are generated). */
export type DrawableType = Exclude<MarkupType, "hyperlink">;
export type DrawableMarkup = Exclude<Markup, HyperlinkMarkup>;

export const isHyperlink = (m: Markup): m is HyperlinkMarkup => m.type === "hyperlink";

/** One entry of the shared sheet index (Yjs `sheets`, keyed by page index). */
export interface SheetInfo {
  /** As printed, e.g. "A-101". */
  number: string;
  title?: string;
  /** Where the number came from — title block text, bookmarks, page labels, or typed by a person. */
  source: "titleblock" | "outline" | "label" | "manual";
}

export type LengthUnit = "mm" | "cm" | "m" | "in" | "ft";

/**
 * Per-page scale. `realPerPoint` = real-world units per PDF point.
 * Measurements are *derived* at draw time from this, so re-calibrating a sheet
 * instantly updates every measurement on it (for every collaborator).
 */
export interface Calibration {
  unit: LengthUnit;
  realPerPoint: number;
  /** Human label, e.g. "1:100" or "Calibrated 7200 mm". */
  label: string;
}

/**
 * A Tool Chest entry: a markup kind + a saved style. Stored in the shared doc,
 * so a team's chest is shared by everyone on the drawing set.
 */
export interface Preset {
  id: PresetId;
  name: string;
  kind: DrawableType;
  style: MarkupStyle;
  /** Section heading in the chest, e.g. "Life Safety", "Data Centre". */
  group: string;
  builtIn?: boolean;
  createdBy?: string;
  createdAt: number;
}

/** mm on the plotted sheet ⇄ PDF points. Pen weights are specified in mm. */
export const PT_PER_MM = 72 / 25.4;

/**
 * A user-defined Markups List column, shared by the whole team (Yjs).
 *  - text / number: a value typed per markup (or per group — fills every row in it)
 *  - formula: computed per markup from quantities and other columns, e.g.
 *      "area * 4500"            → cost at 4,500 per m²
 *      "area * rate"            → cost using a per-markup "rate" number column
 *      "length * 2 + count * 50"
 *    Formulas are parsed by a tiny safe evaluator (no eval) — see takeoff.ts.
 */
export interface CustomColumn {
  id: string;
  name: string;
  /** Identifier other formulas use to reference this column (stable across renames). */
  key: string;
  type: "text" | "number" | "formula";
  formula?: string;
  /** Display prefix/suffix, e.g. "$" or "pax". */
  prefix?: string;
  suffix?: string;
  decimals?: number;
  createdBy?: string;
  createdAt: number;
}

/** Append-only comment on a markup (a Y.Array, so concurrent comments never clobber each other). */
export interface MarkupComment {
  id: string;
  markupId: MarkupId;
  author: string;
  text: string;
  at: number;
}
