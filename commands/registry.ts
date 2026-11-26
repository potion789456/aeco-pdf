import { AVAILABLE_TOOLS, toolDef } from "../viewer/tools";
import { DEFAULT_TOOL } from "../state/uiStore";
import { MARKUP_STATUSES, STATUS_META } from "../viewer/model/types";
import type { Command, CommandContext } from "./types";

const ui = (c: CommandContext) => c.ui.getState();

/**
 * Every user-invokable action. The command palette renders it, the global
 * hotkey handler matches against it, and tooltips read shortcuts from it — so
 * there is exactly one place to add a feature.
 *
 * STATIC commands are below; DYNAMIC ones (one per Tool Chest preset, read live
 * from the shared Yjs doc) are appended by `getCommands()`.
 */
export const COMMANDS: readonly Command[] = [
  // ── file ──────────────────────────────────────────────────────────────
  { id: "file.save", title: "Save", group: "File", shortcut: "mod+s", whileTyping: true, keywords: ["write", "store"], run: (c) => c.files.save(false) },
  { id: "file.saveAs", title: "Save As…", group: "File", shortcut: "mod+shift+s", whileTyping: true, keywords: ["copy", "rename", "download", "share"], run: (c) => c.files.save(true) },
  { id: "file.print", title: "Print…", group: "File", shortcut: "mod+p", whileTyping: true, keywords: ["printer", "paper", "plot"], run: (c) => c.files.print() },
  { id: "file.close", title: "Close File", group: "File", keywords: ["home", "exit"], run: (c) => c.files.close() },
  { id: "file.settings", title: "Settings…", group: "File", keywords: ["preferences", "options", "wheel", "scroll", "zoom"], run: (c) => ui(c).openModal({ kind: "settings" }) },
  {
    id: "file.signature",
    title: "Change My Signature…",
    group: "File",
    keywords: ["sign", "signature", "initials", "redraw"],
    run: (c) => ui(c).openSignaturePad(false),
  },

  // ── meta (hotkey-only) ────────────────────────────────────────────────
  {
    id: "palette.toggle",
    title: "Command Palette",
    group: "View",
    shortcut: "mod+k",
    hidden: true,
    allowInModal: true,
    run: (c) => ui(c).togglePalette(),
  },
  {
    id: "escape",
    title: "Cancel",
    group: "Tools",
    shortcut: "escape",
    hidden: true,
    // Esc peels back one layer at a time: gesture → selection → tool.
    run: (c) => {
      if (c.viewer?.cancelGesture()) return;
      if (ui(c).search) return ui(c).setSearch(null);
      if (ui(c).selection.length) return ui(c).select([]);
      if (ui(c).activeTool !== DEFAULT_TOOL || ui(c).activePresetId) ui(c).setTool(DEFAULT_TOOL);
    },
  },

  // ── tools (generated from the tool registry) ──────────────────────────
  ...AVAILABLE_TOOLS.map<Command>((t) => ({
    id: `tool.${t.id}`,
    title: t.label,
    group: "Tools",
    shortcut: t.shortcut,
    aliases: t.aliases,
    keywords: t.keywords,
    toolId: t.id,
    isActive: (c) => ui(c).activeTool === t.id && !ui(c).activePresetId,
    run: (c) => ui(c).setTool(t.id),
  })),

  // ── tool chest ────────────────────────────────────────────────────────
  {
    id: "panel.toggle",
    title: "Toggle Properties & Tool Chest",
    group: "Tool Chest",
    shortcut: "t",
    keywords: ["presets", "styles", "sidebar", "library", "inspector", "properties"],
    run: (c) => ui(c).togglePanel(),
  },

  // ── selection ─────────────────────────────────────────────────────────
  {
    id: "selection.all",
    title: "Select All on Page",
    group: "Selection",
    shortcut: "mod+a",
    enabled: (c) => c.doc.markupsOnPage(ui(c).pageIndex).some((m) => m.type !== "hyperlink"),
    run: (c) => {
      ui(c).setTool(DEFAULT_TOOL);
      ui(c).select(c.doc.markupsOnPage(ui(c).pageIndex).filter((m) => m.type !== "hyperlink").map((m) => m.id));
    },
  },
  {
    id: "selection.savePreset",
    title: "Save Selection to Tool Chest",
    group: "Selection",
    shortcut: "mod+alt+s",
    keywords: ["preset", "tool chest", "style", "reuse"],
    enabled: (c) => ui(c).selection.length === 1,
    run: (c) => ui(c).requestSavePreset(),
  },
  {
    id: "selection.delete",
    title: "Delete Selection",
    group: "Selection",
    shortcut: "delete",
    aliases: ["backspace"],
    keywords: ["remove"],
    enabled: (c) => ui(c).selection.length > 0,
    run: (c) => {
      const ids = ui(c).selection;
      const locked = ids.map((id) => c.session.presence.holderOf(id)).find(Boolean);
      if (locked) return ui(c).notify(`${locked.user.name} is editing this markup right now`, "warn");
      ui(c).select([]);
      c.doc.removeMarkups(ids);
    },
  },

  // ── status workflow (one per status; applies to the whole selection) ──
  ...MARKUP_STATUSES.map<Command>((st) => ({
    id: `status.${st}`,
    title: st === "none" ? "Clear Status" : `Mark as ${STATUS_META[st].label}`,
    group: "Selection",
    keywords: ["status", "punch list", "workflow", "review", STATUS_META[st].label.toLowerCase()],
    enabled: (c) => ui(c).selection.some((id) => c.doc.markup(id)?.type !== "hyperlink"),
    run: (c) => {
      const n = c.doc.setStatus(ui(c).selection, st, c.session.user.name);
      if (n) ui(c).notify(`${n} markup${n === 1 ? "" : "s"} marked ${STATUS_META[st].label}`);
    },
  })),

  // ── view ──────────────────────────────────────────────────────────────
  {
    id: "view.find",
    title: "Find Text…",
    group: "View",
    shortcut: "mod+f",
    whileTyping: true,
    keywords: ["search", "find", "word", "text"],
    run: (c) => ui(c).setSearch(ui(c).search ?? { query: "", hits: [], active: -1, done: 0 }),
  },
  {
    id: "view.pages",
    title: "Toggle Page Thumbnails",
    group: "View",
    shortcut: "mod+shift+p",
    keywords: ["thumbnails", "pages", "sidebar", "organize", "reorder"],
    isActive: (c) => ui(c).pagesOpen,
    run: (c) => ui(c).togglePages(),
  },
  {
    id: "view.wheel",
    title: "Mouse Wheel Zooms (Bluebeam Style)",
    group: "View",
    keywords: ["scroll", "wheel", "zoom", "bluebeam", "acrobat", "mouse"],
    isActive: (c) => ui(c).wheelMode === "zoom",
    run: (c) => ui(c).setWheelMode(ui(c).wheelMode === "zoom" ? "pan" : "zoom"),
  },
  {
    id: "view.fit",
    title: "Zoom to Fit",
    group: "View",
    shortcut: "shift+1",
    aliases: ["f"],
    keywords: ["fit page", "whole sheet"],
    run: (c) => c.viewer?.fit(),
  },
  { id: "view.zoomIn", title: "Zoom In", group: "View", shortcut: "=", aliases: ["plus"], run: (c) => c.viewer?.zoomBy(1.25) },
  { id: "view.zoomOut", title: "Zoom Out", group: "View", shortcut: "-", run: (c) => c.viewer?.zoomBy(0.8) },
  {
    id: "view.actual",
    title: "Zoom to 100%",
    group: "View",
    shortcut: "shift+0",
    keywords: ["actual size", "1:1"],
    run: (c) => c.viewer?.zoomTo(1),
  },

  // ── navigate ──────────────────────────────────────────────────────────
  {
    id: "page.next",
    title: "Next Page",
    group: "Navigate",
    shortcut: "pagedown",
    keywords: ["sheet"],
    enabled: (c) => ui(c).pageIndex < ui(c).numPages - 1,
    run: (c) => ui(c).setPage(ui(c).pageIndex + 1),
  },
  {
    id: "page.prev",
    title: "Previous Page",
    group: "Navigate",
    shortcut: "pageup",
    keywords: ["sheet"],
    enabled: (c) => ui(c).pageIndex > 0,
    run: (c) => ui(c).setPage(ui(c).pageIndex - 1),
  },

  {
    id: "nav.back",
    title: "Go Back",
    group: "Navigate",
    shortcut: "alt+arrowleft",
    keywords: ["previous view", "history", "return", "hyperlink"],
    enabled: (c) => ui(c).navStack.length > 0,
    run: (c) => c.viewer?.goBack(),
  },

  // ── pages ─────────────────────────────────────────────────────────────
  { id: "pages.rotateRight", title: "Rotate Page Right", group: "Pages", keywords: ["turn", "clockwise", "orientation"], run: (c) => void c.files.editPages([{ op: "rotate", page: ui(c).pageIndex, delta: 90 }]) },
  { id: "pages.rotateLeft", title: "Rotate Page Left", group: "Pages", keywords: ["turn", "anticlockwise", "counterclockwise"], run: (c) => void c.files.editPages([{ op: "rotate", page: ui(c).pageIndex, delta: -90 }]) },
  {
    id: "pages.delete",
    title: "Delete Page",
    group: "Pages",
    keywords: ["remove page"],
    enabled: (c) => ui(c).numPages > 1,
    run: (c) => void c.files.editPages([{ op: "delete", page: ui(c).pageIndex }], `Delete page ${ui(c).pageIndex + 1}?`),
  },
  { id: "pages.insertPdf", title: "Insert Pages from PDF…", group: "Pages", keywords: ["merge", "combine", "append", "add file"], run: (c) => c.files.insertPdf(ui(c).pageIndex) },
  { id: "pages.extract", title: "Extract Pages…", group: "Pages", keywords: ["split", "save pages", "export pages"], run: (c) => ui(c).openModal({ kind: "extract" }) },

  // ── hyperlinks ────────────────────────────────────────────────────────
  {
    id: "links.page",
    title: "Batch Link This Sheet",
    group: "Navigate",
    keywords: ["hyperlink", "auto link", "callout", "sheet reference", "detail", "cross reference", "batch"],
    run: (c) => ui(c).requestLinks("page"),
  },
  {
    id: "links.all",
    title: "Batch Link All Sheets",
    group: "Navigate",
    keywords: ["hyperlink", "auto link", "callout", "sheet reference", "detail", "cross reference", "batch", "whole set"],
    run: (c) => ui(c).requestLinks("all"),
  },
  {
    id: "links.show",
    title: "Show Hyperlinks",
    group: "View",
    shortcut: "shift+l",
    keywords: ["links", "highlight", "outline", "callouts"],
    isActive: (c) => ui(c).showLinks,
    run: (c) => ui(c).toggleShowLinks(),
  },
  {
    id: "links.removePage",
    title: "Remove Hyperlinks on This Sheet",
    group: "Edit",
    keywords: ["delete links", "clear links", "batch link"],
    enabled: (c) => c.doc.linksOnPage(ui(c).pageIndex).length > 0,
    run: (c) => {
      const n = c.doc.removeLinks([ui(c).pageIndex], true);
      ui(c).notify(`Removed ${n} hyperlink${n === 1 ? "" : "s"}`);
    },
  },
  {
    id: "links.removeAll",
    title: "Remove All Auto-Generated Hyperlinks",
    group: "Edit",
    keywords: ["delete links", "clear links", "batch link"],
    enabled: (c) => c.doc.allMarkups().some((m) => m.type === "hyperlink"),
    run: (c) => {
      const n = c.doc.removeLinks();
      ui(c).notify(`Removed ${n} hyperlink${n === 1 ? "" : "s"}`);
    },
  },

  // ── edit ──────────────────────────────────────────────────────────────
  { id: "edit.undo", title: "Undo", group: "Edit", shortcut: "mod+z", enabled: (c) => c.doc.canUndo(), run: (c) => c.doc.undo() },
  {
    id: "edit.redo",
    title: "Redo",
    group: "Edit",
    shortcut: "mod+shift+z",
    aliases: ["mod+y"],
    enabled: (c) => c.doc.canRedo(),
    run: (c) => c.doc.redo(),
  },
  {
    id: "edit.clearPage",
    title: "Clear Markups on This Page",
    group: "Edit",
    keywords: ["delete all", "remove"],
    enabled: (c) => c.doc.markupsOnPage(ui(c).pageIndex).length > 0,
    run: (c) => c.doc.clearPage(ui(c).pageIndex),
  },

  // ── takeoff & comparison ──────────────────────────────────────────────
  {
    id: "markups.toggle",
    title: "Toggle Markups List",
    group: "Takeoff",
    shortcut: "shift+m",
    keywords: ["table", "quantities", "takeoff", "schedule", "export", "csv", "summary"],
    run: (c) => ui(c).toggleMarkups(),
  },
  {
    id: "revision.compare",
    title: "Compare with Revision…",
    group: "Takeoff",
    keywords: ["overlay", "lightbox", "diff", "compare", "issue", "version"],
    run: (c) => c.compareRevision(),
  },
  {
    id: "revision.close",
    title: "Close Revision Overlay",
    group: "Takeoff",
    enabled: (c) => !!ui(c).revision,
    run: (c) => c.closeRevision(),
  },

  // ── document ──────────────────────────────────────────────────────────
  { id: "doc.open", title: "Open PDF…", group: "File", shortcut: "mod+o", keywords: ["file", "load"], run: (c) => c.openFile() },
  {
    id: "doc.flatten",
    title: "Flatten & Export PDF…",
    group: "Document",
    shortcut: "mod+shift+e",
    keywords: ["export", "flatten", "bake", "save as", "download", "print", "issue", "contractor", "send"],
    run: (c) => ui(c).openFlatten(),
  },
  {
    id: "account.signOut",
    title: "Change My Name / Sign Out",
    group: "File",
    keywords: ["log out", "switch user", "account", "identity", "name", "author"],
    run: (c) => c.signOut(),
  },
];

/** One command per Tool Chest preset; the first nine get number-key slots. */
function presetCommands(c: CommandContext): Command[] {
  return c.doc.presetList().map((p, i) => ({
    id: `preset.${p.id}`,
    title: p.name,
    group: "Tool Chest",
    shortcut: i < 9 ? String(i + 1) : undefined,
    keywords: [p.group, toolDef(p.kind).label, "preset", "tool chest"],
    presetId: p.id,
    isActive: (cc) => ui(cc).activePresetId === p.id,
    run: (cc) => ui(cc).setTool(p.kind, p.id),
  }));
}

/** Static + dynamic commands. Cheap: presets are a cached snapshot of the Yjs doc. */
export function getCommands(c: CommandContext): Command[] {
  return [...COMMANDS, ...presetCommands(c)];
}

export const GROUP_ORDER = ["File", "Tools", "Tool Chest", "Selection", "View", "Navigate", "Pages", "Edit", "Takeoff", "Document"] as const;
