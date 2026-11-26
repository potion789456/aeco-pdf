import { VISION_URL } from "../../config";
import { createHighlightTool, createInkTool, createNoteTool, createSignatureTool, createTextTool } from "./annotateTools";
import { createPanTool } from "./panTool";
import { createPolylineTool } from "./polylineTool";
import { createCloudTool, createEllipseTool, createRectangleTool } from "./rectangleTool";
import { createRoomTool } from "./roomTool";
import { createCalibrateTool, createLengthTool, createLineTool } from "./twoPointTool";
import type { Tool, ToolId } from "./types";

export type ToolGroup = "select" | "annotate" | "shapes" | "measure" | "ai";

export interface ToolDef {
  id: ToolId;
  /** Title as shown in the command palette and tooltips. */
  label: string;
  /** Short name for the tool strip. */
  short: string;
  group: ToolGroup;
  /** Primary shortcut (shown in UI) + aliases. Syntax: see commands/shortcuts.ts */
  shortcut: string;
  aliases?: string[];
  keywords?: string[];
  /** One-line usage hint shown above the toolbar while the tool is active. */
  hint?: string;
  create: () => Tool;
}

/**
 * Tool registry — the single source the command palette, hotkeys, tool strip
 * and ViewerController all read from. Tool Chest presets reuse these tools
 * with a saved style (see model/presets.ts).
 */
export const TOOLS: readonly ToolDef[] = [
  {
    id: "pan",
    label: "Select / Pan",
    short: "Select",
    group: "select",
    shortcut: "v",
    keywords: ["select", "hand", "move", "navigate", "pan mode", "arrow"],
    create: createPanTool,
  },
  // ── everyday markup (Acrobat-style) ──
  {
    id: "highlight",
    label: "Highlight Text",
    short: "Highlight",
    group: "annotate",
    shortcut: "h",
    keywords: ["highlight", "marker", "text", "yellow"],
    hint: "Drag across text to highlight it · on scans it draws a highlighter stroke",
    create: () => createHighlightTool("highlight"),
  },
  {
    id: "strikeout",
    label: "Strike Out Text",
    short: "Strike",
    group: "annotate",
    shortcut: "k",
    keywords: ["strikethrough", "delete text", "cross out"],
    hint: "Drag across text to strike it out",
    create: () => createHighlightTool("strikeout"),
  },
  {
    id: "underline",
    label: "Underline Text",
    short: "Underline",
    group: "annotate",
    shortcut: "u",
    keywords: ["underline", "text"],
    hint: "Drag across text to underline it",
    create: () => createHighlightTool("underline"),
  },
  {
    id: "ink",
    label: "Pen",
    short: "Pen",
    group: "annotate",
    shortcut: "d",
    keywords: ["draw", "freehand", "pencil", "ink", "sketch", "handwriting"],
    hint: "Draw freehand · strokes in quick succession stay one markup",
    create: () => createInkTool(),
  },
  {
    id: "text",
    label: "Text Box",
    short: "Text",
    group: "annotate",
    shortcut: "x",
    keywords: ["type", "typewriter", "free text", "write", "label", "callout"],
    hint: "Click to add a text box (or drag to size it), then type · Esc to finish",
    create: createTextTool,
  },
  {
    id: "note",
    label: "Sticky Note",
    short: "Note",
    group: "annotate",
    shortcut: "n",
    keywords: ["comment", "note", "sticky", "remark"],
    hint: "Click to place a note, then type",
    create: createNoteTool,
  },
  {
    id: "signature",
    label: "Sign",
    short: "Sign",
    group: "annotate",
    shortcut: "s",
    keywords: ["signature", "sign", "initials", "fill and sign"],
    hint: "Click where your signature goes · ⌘K › Change My Signature to redraw it",
    create: createSignatureTool,
  },
  // ── shapes ──
  {
    id: "rect",
    label: "Rectangle",
    short: "Rectangle",
    group: "shapes",
    shortcut: "r",
    keywords: ["box", "square", "markup", "shape", "zone"],
    hint: "Drag to draw · Shift for a square",
    create: createRectangleTool,
  },
  {
    id: "ellipse",
    label: "Ellipse",
    short: "Ellipse",
    group: "shapes",
    shortcut: "e",
    keywords: ["circle", "oval", "shape"],
    hint: "Drag to draw · Shift for a circle",
    create: createEllipseTool,
  },
  {
    id: "cloud",
    label: "Revision Cloud",
    short: "Cloud",
    group: "shapes",
    shortcut: "o",
    keywords: ["cloud", "revision", "rfi", "change"],
    hint: "Drag to draw a cloud",
    create: createCloudTool,
  },
  {
    id: "line",
    label: "Arrow / Line",
    short: "Arrow",
    group: "shapes",
    shortcut: "a",
    keywords: ["arrow", "line", "leader", "pointer"],
    hint: "Click two points, or drag · Shift snaps to 45°",
    create: createLineTool,
  },
  {
    id: "polyline",
    label: "Polyline / Polygon",
    short: "Polyline",
    group: "shapes",
    shortcut: "p",
    keywords: ["path", "route", "egress", "circulation", "polygon", "area", "zone"],
    hint: "Click to add points · Double-click or Enter to finish · click first point to close",
    create: createPolylineTool,
  },
  // ── measure ──
  {
    id: "length",
    label: "Measure Length",
    short: "Length",
    group: "measure",
    shortcut: "m",
    aliases: ["l"],
    keywords: ["distance", "dimension", "ruler", "measure"],
    hint: "Click two points, or drag · Shift snaps to 45°",
    create: createLengthTool,
  },
  {
    id: "calibrate",
    label: "Calibrate Scale",
    short: "Calibrate",
    group: "measure",
    shortcut: "c",
    keywords: ["scale", "ratio", "units", "set scale"],
    hint: "Pick two points of a known distance",
    create: createCalibrateTool,
  },
  {
    id: "room",
    label: "Detect Room Area (AI)",
    short: "Room (AI)",
    group: "ai",
    shortcut: "g",
    keywords: ["room", "area", "space", "trace", "auto", "ai", "flood fill", "gfa", "nla"],
    hint: "Click inside a room — its walls are traced into an area (fit the whole room in view)",
    create: createRoomTool,
  },
];

export const toolDef = (id: ToolId): ToolDef => TOOLS.find((t) => t.id === id)!;

/** Tools offered in the UI (AI tools only when a vision service is configured). */
export const AVAILABLE_TOOLS: readonly ToolDef[] = TOOLS.filter((t) => t.group !== "ai" || !!VISION_URL);

/** Tools that create markups whose style can be saved as / driven by a Tool Chest preset. */
export const MARKUP_TOOLS = ["rect", "ellipse", "cloud", "line", "polyline", "length", "ink", "highlight", "text", "note"] as const;

export type { Tool, ToolId, ToolContext, PointerInfo, Draft } from "./types";
