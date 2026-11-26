import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";
import type { Point } from "../viewer/geometry";
import { getSignature } from "./signature";
import type { DrawableType, MarkupId, MarkupStyle, PresetId } from "../viewer/model/types";
import type { SearchHit } from "../viewer/text/textSelect";
import type { ToolId } from "../viewer/tools/types";

/**
 * LOCAL, per-user UI state (never synced as document data): which tool is
 * active, what I have selected, which modal is open, where I'm looking.
 * Shared document state lives in Yjs (DocStore); what others should *see* of
 * my UI state (cursor, selection, tool) is mirrored into awareness by the shell.
 *
 * A *vanilla* zustand store so the framework-agnostic ViewerController can
 * subscribe directly; React reads it through `useUi(selector)`.
 */
export type Modal =
  | null
  | { kind: "palette" }
  | { kind: "calibrate"; page: number; a: Point; b: Point }
  | { kind: "flatten" }
  | { kind: "signature"; thenPlace: boolean }
  | { kind: "settings" }
  | { kind: "extract" };

export type WheelMode = "pan" | "zoom";

export interface SearchState {
  query: string;
  hits: readonly SearchHit[];
  /** Index into hits of the current match (-1 = none yet). */
  active: number;
  /** Pages searched so far / total. */
  done: number;
}

/** Where you were before following a hyperlink (Back returns to exactly this view). */
export interface NavEntry {
  page: number;
  cam: { zoom: number; x: number; y: number };
}

export interface Notice {
  id: number;
  text: string;
  tone: "info" | "warn";
}

const EMPTY_SELECTION: readonly MarkupId[] = Object.freeze([]);

/** Revision overlay ("lightbox") settings. The second PDF itself lives in the ViewerController. */
export interface RevisionState {
  name: string;
  numPages: number;
  /** 0 = only the current issue, 0.5 = both overlaid, 1 = only the revision. */
  mix: number;
  /** Red = current issue, green = revision, dark = unchanged (off = plain grey overlay). */
  colorize: boolean;
}

export interface UiState {
  activeTool: ToolId;
  /** When set, the active tool draws with this Tool Chest preset's style. */
  activePresetId: PresetId | null;
  /** Local style overrides for plain (non-preset) tools, edited in the inspector. */
  toolStyles: Partial<Record<DrawableType, MarkupStyle>>;
  /** Selected markup ids (broadcast to peers via awareness). Stable reference until it changes. */
  selection: readonly MarkupId[];
  panelOpen: boolean;
  /** Bumped to ask the inspector to open its "save to tool chest" form. */
  saveRequest: number;
  notice: Notice | null;
  /** Bottom Markups List panel. */
  markupsOpen: boolean;
  markupsHeight: number;
  revision: RevisionState | null;
  /** Latest "trace this room" click from the room tool (handled by shell/RoomDetectFlow). */
  roomRequest: { id: number; page: number; point: Point } | null;
  /** Latest "Batch Link" request (handled by shell/BatchLinkFlow). */
  linkRequest: { id: number; scope: "page" | "all" } | null;
  /** Outline every hyperlink on the sheet. */
  showLinks: boolean;
  /** Back stack for hyperlink navigation (most recent last). */
  navStack: readonly NavEntry[];
  /** Text box / note open in the inline editor. */
  editingText: MarkupId | null;
  /** Search bar (Ctrl+F); null = closed. */
  search: SearchState | null;
  /** Page thumbnails sidebar. */
  pagesOpen: boolean;
  /** Mouse wheel: pan (Acrobat / trackpads) or zoom (Bluebeam / CAD). Ctrl+wheel always zooms. */
  wheelMode: WheelMode;
  modal: Modal;
  zoom: number;
  pageIndex: number;
  numPages: number;

  setTool(id: ToolId, presetId?: PresetId | null): void;
  select(ids: readonly MarkupId[]): void;
  toggleSelected(id: MarkupId): void;
  setToolStyle(kind: DrawableType, style: MarkupStyle): void;
  requestLinks(scope: "page" | "all"): void;
  toggleShowLinks(on?: boolean): void;
  pushNav(e: NavEntry): void;
  popNav(): NavEntry | undefined;
  openFlatten(): void;
  startTextEdit(id: MarkupId): void;
  endTextEdit(): void;
  openSignaturePad(thenPlace?: boolean): void;
  openModal(m: Modal): void;
  setSearch(s: SearchState | null): void;
  togglePages(open?: boolean): void;
  setWheelMode(m: WheelMode): void;
  setNumPages(n: number): void;
  togglePanel(open?: boolean): void;
  requestSavePreset(): void;
  notify(text: string, tone?: Notice["tone"]): void;
  toggleMarkups(open?: boolean): void;
  setMarkupsHeight(px: number): void;
  setRevision(r: RevisionState | null): void;
  requestRoom(page: number, point: Point): void;
  updateRevision(patch: Partial<RevisionState>): void;
  openPalette(): void;
  togglePalette(): void;
  closeModal(): void;
  requestCalibration(page: number, a: Point, b: Point): void;
  setZoom(zoom: number): void;
  setPage(index: number): void;
}

export const DEFAULT_TOOL: ToolId = "pan";

function loadWheel(): WheelMode {
  try {
    return localStorage.getItem("aeco.wheel") === "zoom" ? "zoom" : "pan";
  } catch {
    return "pan";
  }
}

let noticeSeq = 0;

export function createUiStore(numPages: number) {
  return createStore<UiState>()((set, get) => ({
    activeTool: DEFAULT_TOOL,
    activePresetId: null,
    toolStyles: {},
    selection: EMPTY_SELECTION,
    panelOpen: false,
    saveRequest: 0,
    notice: null,
    markupsOpen: false,
    markupsHeight: 280,
    revision: null,
    roomRequest: null,
    linkRequest: null,
    showLinks: false,
    navStack: [],
    editingText: null,
    search: null,
    pagesOpen: false,
    wheelMode: loadWheel(),
    modal: null,
    zoom: 1,
    pageIndex: 0,
    numPages,

    // Picking a drawing tool clears the selection (Figma behaviour).
    setTool: (activeTool, presetId = null) =>
      set({
        activeTool,
        activePresetId: presetId,
        selection: activeTool === "pan" ? get().selection : EMPTY_SELECTION,
        // First time with Sign: draw the signature straight away.
        ...(activeTool === "signature" && !getSignature() && !get().modal ? { modal: { kind: "signature" as const, thenPlace: true } } : {}),
      }),
    select: (ids) => {
      const cur = get().selection;
      if (ids.length === cur.length && ids.every((id, i) => id === cur[i])) return; // keep reference stable
      set({ selection: ids.length ? [...ids] : EMPTY_SELECTION });
    },
    toggleSelected: (id) => {
      const cur = get().selection;
      set({ selection: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] });
    },
    setToolStyle: (kind, style) => set({ toolStyles: { ...get().toolStyles, [kind]: style } }),
    requestLinks: (scope) => set({ linkRequest: { id: (get().linkRequest?.id ?? 0) + 1, scope } }),
    toggleShowLinks: (on) => set({ showLinks: on ?? !get().showLinks }),
    pushNav: (e) => set({ navStack: [...get().navStack.slice(-49), e] }),
    popNav: () => {
      const s = get().navStack;
      const e = s[s.length - 1];
      if (e) set({ navStack: s.slice(0, -1) });
      return e;
    },
    openFlatten: () => set({ modal: { kind: "flatten" } }),
    startTextEdit: (id) => set({ editingText: id }),
    endTextEdit: () => set({ editingText: null }),
    openSignaturePad: (thenPlace = false) => set({ modal: { kind: "signature", thenPlace } }),
    openModal: (modal) => set({ modal }),
    setSearch: (search) => set({ search }),
    togglePages: (open) => set({ pagesOpen: open ?? !get().pagesOpen }),
    setWheelMode: (wheelMode) => {
      try {
        localStorage.setItem("aeco.wheel", wheelMode);
      } catch {
        /* ignore */
      }
      set({ wheelMode });
    },
    setNumPages: (numPages) => set({ numPages, pageIndex: Math.min(get().pageIndex, Math.max(0, numPages - 1)), selection: EMPTY_SELECTION, navStack: [] }),
    togglePanel: (open) => set({ panelOpen: open ?? !get().panelOpen }),
    requestSavePreset: () => set({ panelOpen: true, saveRequest: get().saveRequest + 1 }),
    notify: (text, tone = "info") => {
      const notice = { id: ++noticeSeq, text, tone };
      set({ notice });
      setTimeout(() => get().notice?.id === notice.id && set({ notice: null }), 3200);
    },
    toggleMarkups: (open) => set({ markupsOpen: open ?? !get().markupsOpen }),
    setMarkupsHeight: (px) => set({ markupsHeight: Math.round(Math.max(140, Math.min(px, window.innerHeight * 0.75))) }),
    setRevision: (revision) => set({ revision }),
    requestRoom: (page, point) => set({ roomRequest: { id: (get().roomRequest?.id ?? 0) + 1, page, point } }),
    updateRevision: (patch) => {
      const r = get().revision;
      if (r) set({ revision: { ...r, ...patch } });
    },
    openPalette: () => set({ modal: { kind: "palette" } }),
    togglePalette: () => set({ modal: get().modal?.kind === "palette" ? null : { kind: "palette" } }),
    closeModal: () => set({ modal: null }),
    requestCalibration: (page, a, b) => set({ modal: { kind: "calibrate", page, a, b } }),
    setZoom: (zoom) => set({ zoom }),
    setPage: (i) => set({ pageIndex: Math.max(0, Math.min(get().numPages - 1, i)), selection: EMPTY_SELECTION }),
  }));
}

export type UiStore = ReturnType<typeof createUiStore>;

/** React binding. Select primitives (or stable references) only. */
export const useUiStore = <T,>(store: UiStore, selector: (s: UiState) => T): T => useStore(store, selector);
