import { PT_PER_MM, type MarkupStyle, type Preset } from "./types";

/** Hyperlinks are invisible (opacity 0) until hovered / selected / "Show Hyperlinks". */
export const HYPERLINK_STYLE: MarkupStyle = { stroke: "#2563eb", fill: "#3b82f6", fillOpacity: 0.12, width: 0, opacity: 0, dash: "solid" };

const mm = (v: number) => +(v * PT_PER_MM).toFixed(3);

/** Pen weights offered in the style editor (mm on the plotted sheet). */
export const PEN_WEIGHTS_MM = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2] as const;

/** Default look for each plain (non-preset) tool. */
export const DEFAULT_STYLES = {
  rect: { stroke: "#e11d48", fill: "#e11d48", fillOpacity: 0.07, width: mm(0.5), opacity: 1, dash: "solid" },
  cloud: { stroke: "#dc2626", fill: null, width: mm(0.5), opacity: 1, dash: "solid" },
  length: { stroke: "#e11d48", fill: null, width: mm(0.35), opacity: 1, dash: "solid" },
  polyline: { stroke: "#2563eb", fill: null, width: mm(0.5), opacity: 1, dash: "solid", arrow: false },
  ellipse: { stroke: "#e11d48", fill: null, width: mm(0.5), opacity: 1, dash: "solid" },
  line: { stroke: "#e11d48", fill: null, width: mm(0.5), opacity: 1, dash: "solid", arrow: true },
  ink: { stroke: "#1d4ed8", fill: null, width: mm(0.5), opacity: 1, dash: "solid" },
  highlight: { stroke: "#facc15", fill: null, width: 0, opacity: 0.55, dash: "solid" },
  text: { stroke: "#b91c1c", fill: null, width: 0, opacity: 1, dash: "solid", fontSize: 12 },
  note: { stroke: "#a16207", fill: "#fde047", fillOpacity: 1, width: 0.75, opacity: 1, dash: "solid" },
} satisfies Record<Preset["kind"], MarkupStyle>;

/**
 * Built-in chest, seeded into the shared doc once per document. IDs are fixed,
 * so two clients seeding concurrently converge on the same records instead of
 * duplicating them.
 */
const CORE_PRESETS: readonly Omit<Preset, "createdAt">[] = [
  {
    id: "builtin:revision-cloud",
    name: "Revision Cloud",
    kind: "cloud",
    group: "Revisions",
    builtIn: true,
    style: { stroke: "#dc2626", fill: null, width: mm(0.5), opacity: 1, dash: "solid" },
  },
  {
    id: "builtin:egress-path",
    name: "Egress Path",
    kind: "polyline",
    group: "Life Safety",
    builtIn: true,
    style: { stroke: "#16a34a", fill: null, width: mm(1), opacity: 1, dash: "dashed", arrow: true },
  },
  {
    id: "builtin:circulation-loop",
    name: "Circulation Loop",
    kind: "polyline",
    group: "Circulation",
    builtIn: true,
    style: { stroke: "#ea580c", fill: null, width: mm(0.7), opacity: 1, dash: "solid", arrow: true },
  },
  {
    id: "builtin:cold-aisle",
    name: "Cold Aisle Containment",
    kind: "rect",
    group: "Data Centre",
    builtIn: true,
    style: { stroke: "#2563eb", fill: "#3b82f6", fillOpacity: 0.2, width: mm(0.35), opacity: 1, dash: "solid" },
  },
  {
    id: "builtin:hot-aisle",
    name: "Hot Aisle Containment",
    kind: "rect",
    group: "Data Centre",
    builtIn: true,
    style: { stroke: "#dc2626", fill: "#ef4444", fillOpacity: 0.2, width: mm(0.35), opacity: 1, dash: "solid" },
  },
];

export const USER_GROUP = "My Tools";

/** Presets the AI features draw with (ensured on first use, so older docs get them too). */
export const AI_DETECTION_PRESET: Omit<Preset, "createdAt"> = {
  id: "builtin:ai-detection",
  name: "AI Detection",
  kind: "rect",
  group: "AI",
  builtIn: true,
  style: { stroke: "#ca8a04", fill: "#facc15", fillOpacity: 0.3, width: mm(0.35), opacity: 1, dash: "solid" },
};

export const AI_ROOM_PRESET: Omit<Preset, "createdAt"> = {
  id: "builtin:ai-room",
  name: "AI Room Area",
  kind: "polyline",
  group: "AI",
  builtIn: true,
  style: { stroke: "#059669", fill: "#10b981", fillOpacity: 0.15, width: mm(0.5), opacity: 1, dash: "dashed" },
};

export const BUILT_IN_PRESETS: readonly Omit<Preset, "createdAt">[] = [...CORE_PRESETS, AI_DETECTION_PRESET, AI_ROOM_PRESET];

/** Text-markup tools share the "highlight" kind but start with their own look. */
const VARIANT_STYLES: Record<string, MarkupStyle> = {
  strikeout: { stroke: "#dc2626", fill: null, width: 1, opacity: 1, dash: "solid" },
  underline: { stroke: "#16a34a", fill: null, width: 1, opacity: 1, dash: "solid" },
};

/** Default style for a tool id (falls back to the rectangle's). */
export function defaultStyleFor(tool: string): MarkupStyle {
  return VARIANT_STYLES[tool] ?? (DEFAULT_STYLES as Record<string, MarkupStyle>)[tool] ?? DEFAULT_STYLES.rect;
}
