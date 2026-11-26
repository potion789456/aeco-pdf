import { useSyncExternalStore } from "react";
import * as Y from "yjs";
import type { Box, Point } from "../geometry";
import { YCollection, type Codec } from "./collection";
import { hitTest, markupBounds } from "./markupGeometry";
import { GridIndex } from "./spatialIndex";
import { BUILT_IN_PRESETS } from "./presets";
import type {
  Calibration,
  CustomColumn,
  HyperlinkMarkup,
  Markup,
  MarkupComment,
  MarkupId,
  MarkupStatus,
  MarkupStyle,
  Preset,
  PresetId,
  SheetInfo,
  StatusEvent,
} from "./types";

/**
 * The shared, CRDT-backed document. Markups, calibrations and the Tool Chest
 * live here and ONLY here; React and the canvas read snapshots derived from it
 * and write through the methods below. The network layer (collab/session.ts)
 * attaches providers to `doc` — this class doesn't know whether it's online.
 *
 * Schema v5:
 *   doc
 *   ├─ meta          Y.Map   { schema: 5, presetsSeeded: true }
 *   ├─ markups       Y.Map<MarkupId, Y.Map>   id · type · page · author · createdAt · subject ·
 *   │                                         presetId · label · status · style(JSON) · geom(JSON) ·
 *   │                                         f:<columnId> (one key per custom-column value) ·
 *   │                                         h:<eventId>  (one key per status-history event)
 *   ├─ order         Y.Array<MarkupId>        draw / z-order
 *   ├─ calibrations  Y.Map<pageIndex, Calibration>
 *   ├─ presets       Y.Map<PresetId, Y.Map>   id · name · kind · group · builtIn ·
 *   │                                         createdBy · createdAt · style(JSON)
 *   ├─ presetOrder   Y.Array<PresetId>        chest order (slot 1–9 = first nine)
 *   ├─ columns       Y.Map<ColumnId, Y.Map>   custom Markups List columns (CustomColumn)
 *   ├─ columnOrder   Y.Array<ColumnId>
 *   ├─ comments      Y.Array<MarkupComment>   append-only
 *   └─ sheets        Y.Map<pageIndex, SheetInfo>   sheet index (Batch Link; editable)
 *
 * Every version so far is purely additive (new optional keys / types), so older docs load as-is.
 * Hyperlinks are ordinary markups (type "hyperlink", geom = { quad, target, text }).
 */
export const SCHEMA_VERSION = 5;

/** Document-level data saved into the PDF alongside the annotations. */
export interface SavedDocData {
  calibrations: Record<string, Calibration>;
  sheets: Record<string, SheetInfo>;
  columns: CustomColumn[];
}
const FIELD_PREFIX = "f:";
/**
 * Status history is one map key per event rather than a nested Y.Array: a
 * nested array would have to be created lazily on older markups, and two
 * people creating it at the same moment would race on the map key (one
 * array — and its entry — would lose). Unique keys can't collide.
 */
const HISTORY_PREFIX = "h:";

/** Transaction origin for changes made by *this* client — the only ones Undo reverts. */
export const LOCAL = Symbol("local");
/** Markups read from the PDF when it was opened (not undoable, not an unsaved change). */
export const IMPORT = "import";
/** Markups moved along with page edits (not undoable — page edits can't be undone). */
export const PAGES = "pages";

const MARKUP_META = ["id", "type", "page", "author", "createdAt", "subject", "presetId", "label", "style", "origin", "status"] as const;

const markupCodec: Codec<Markup> = {
  encode(m) {
    const { id, type, page, author, createdAt, subject, presetId, label, fields, style, origin, status, history, ...geom } = m;
    const out: Record<string, unknown> = { id, type, page, author, createdAt, subject, presetId, label, style, origin, status, geom };
    for (const [k, v] of Object.entries(fields ?? {})) out[FIELD_PREFIX + k] = v;
    for (const ev of history ?? []) out[HISTORY_PREFIX + ev.id] = ev;
    return out;
  },
  decode(y) {
    const geom = y.get("geom") as object | undefined;
    if (!geom || !y.get("type")) return null; // tolerate partially-synced entries
    const m: Record<string, unknown> = { ...geom };
    for (const k of MARKUP_META) {
      const v = y.get(k);
      if (v !== undefined) m[k] = v;
    }
    let fields: Record<string, string | number> | undefined;
    let history: StatusEvent[] | undefined;
    y.forEach((v, k) => {
      if (k.startsWith(FIELD_PREFIX) && v !== null && v !== undefined && v !== "") {
        (fields ??= {})[k.slice(FIELD_PREFIX.length)] = v as string | number;
      } else if (k.startsWith(HISTORY_PREFIX) && v && typeof v === "object") {
        (history ??= []).push(v as StatusEvent);
      }
    });
    if (fields) m.fields = fields;
    if (history) m.history = history.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    return m as unknown as Markup;
  },
};

const COLUMN_FIELDS = ["id", "name", "key", "type", "formula", "prefix", "suffix", "decimals", "createdBy", "createdAt"] as const;
const columnCodec: Codec<CustomColumn> = {
  encode: (c) => ({ ...c }),
  decode(y) {
    if (!y.get("name") || !y.get("type")) return null;
    const c: Record<string, unknown> = {};
    for (const k of COLUMN_FIELDS) {
      const v = y.get(k);
      if (v !== undefined) c[k] = v;
    }
    return c as unknown as CustomColumn;
  },
};

const PRESET_FIELDS = ["id", "name", "kind", "group", "builtIn", "createdBy", "createdAt", "style"] as const;

const presetCodec: Codec<Preset> = {
  encode: (p) => ({ ...p }),
  decode(y) {
    if (!y.get("kind") || !y.get("style")) return null;
    const p: Record<string, unknown> = {};
    for (const k of PRESET_FIELDS) {
      const v = y.get(k);
      if (v !== undefined) p[k] = v;
    }
    return p as unknown as Preset;
  },
};

export class DocStore {
  readonly doc: Y.Doc;
  readonly meta: Y.Map<unknown>;
  readonly markups: YCollection<Markup>;
  readonly presets: YCollection<Preset>;
  readonly columns: YCollection<CustomColumn>;
  readonly comments: Y.Array<MarkupComment>;
  readonly calibrations: Y.Map<Calibration>;
  readonly sheets: Y.Map<SheetInfo>;
  readonly undoManager: Y.UndoManager;
  private sheetCache: ReadonlyMap<number, SheetInfo> | null = null;
  private commentsCache: Map<MarkupId, MarkupComment[]> | null = null;

  private listeners = new Set<() => void>();
  private version = 0;
  private byPage: Map<number, Markup[]> | null = null;
  /** z-order position of each markup (rebuilt with byPage). */
  private z = new Map<MarkupId, number>();
  /** One spatial index per page, maintained incrementally as records change. */
  private indexes = new Map<number, GridIndex>();

  constructor(doc: Y.Doc = new Y.Doc()) {
    this.doc = doc;
    const changed = () => this.changed();
    this.meta = doc.getMap("meta");
    this.markups = new YCollection(
      doc,
      "markups",
      "order",
      markupCodec,
      () => {
        this.byPage = null;
        changed();
      },
      (id, prev, next) => {
        if (prev) this.indexFor(prev.page).remove(id);
        if (next) this.indexFor(next.page).insert(id, markupBounds(next));
      },
    );
    this.presets = new YCollection(doc, "presets", "presetOrder", presetCodec, changed);
    this.columns = new YCollection(doc, "columns", "columnOrder", columnCodec, changed);
    this.comments = doc.getArray<MarkupComment>("comments");
    this.comments.observe(() => {
      this.commentsCache = null;
      changed();
    });
    this.calibrations = doc.getMap<Calibration>("calibrations");
    this.calibrations.observe(changed);
    this.sheets = doc.getMap<SheetInfo>("sheets");
    this.sheets.observe(() => {
      this.sheetCache = null;
      changed();
    });
    this.meta.observe(changed);

    this.undoManager = new Y.UndoManager(
      [
        this.markups.items,
        this.markups.order,
        this.calibrations,
        this.presets.items,
        this.presets.order,
        this.columns.items,
        this.columns.order,
        this.comments,
        this.sheets,
      ],
      { trackedOrigins: new Set([LOCAL]), captureTimeout: 300 },
    );
    this.undoManager.on("stack-item-added", changed);
    this.undoManager.on("stack-item-popped", changed);

    // Unsaved-changes tracking: anything I did (incl. undo/redo and page edits) since open/save.
    doc.on("update", (_u: unknown, origin: unknown) => {
      if ((origin === LOCAL || origin === PAGES || origin === this.undoManager) && !this.dirty) {
        this.dirty = true;
        this.changed();
      }
    });
  }

  private dirty = false;
  isDirty = () => this.dirty;
  /** After a save (or open): no unsaved changes. */
  markClean() {
    this.dirty = false;
    this.changed();
  }
  markDirty() {
    if (this.dirty) return;
    this.dirty = true;
    this.changed();
  }

  private changed() {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  private local(fn: () => void, own = true) {
    this.doc.transact(fn, LOCAL);
    if (own) this.undoManager.stopCapturing(); // one undo step per discrete action
  }

  /**
   * Seed the built-in chest + schema marker. Call once the doc has synced with
   * the server (or when running offline) so we never re-seed presets a team
   * deliberately deleted. Not undoable (untracked origin).
   */
  initialize(seed: readonly Omit<Preset, "createdAt">[] = BUILT_IN_PRESETS) {
    this.doc.transact(() => {
      if ((this.meta.get("schema") as number | undefined) !== SCHEMA_VERSION) this.meta.set("schema", SCHEMA_VERSION);
      if (this.meta.get("presetsSeeded")) return;
      const now = Date.now();
      for (const p of seed) if (!this.presets.has(p.id)) this.presets.add({ ...p, createdAt: now });
      this.meta.set("presetsSeeded", true);
    }, "seed");
  }

  // ── markups ─────────────────────────────────────────────────────────────
  addMarkup(m: Markup) {
    this.local(() => this.markups.add(m));
  }

  /**
   * Many markups in ONE transaction: peers receive them as a single update
   * (they pop in together), and one Ctrl+Z removes the whole batch — e.g. an
   * AI detection run.
   */
  addMarkups(ms: readonly Markup[]) {
    if (!ms.length) return;
    this.local(() => ms.forEach((m) => this.markups.add(m)));
  }

  /** Style is merged as one unit (concurrent restyle + move both survive). */
  updateStyle(id: MarkupId, style: Partial<MarkupStyle>) {
    this.updateStyles([id], style);
  }

  /** Restyle several markups in one transaction (multi-selection in the inspector). */
  updateStyles(ids: readonly MarkupId[], style: Partial<MarkupStyle>) {
    this.local(() => {
      for (const id of ids) {
        const cur = this.markups.field<MarkupStyle>(id, "style");
        if (cur) this.markups.setFields(id, { style: { ...cur, ...style } });
      }
    }, false);
  }

  /** Geometry is replaced as one unit so a shape can never end up half-moved. */
  updateGeometry(id: MarkupId, geom: Record<string, unknown>) {
    this.updateGeometries(new Map([[id, geom]]));
  }

  /** Several markups in ONE transaction (multi-select move): peers see them move together. */
  updateGeometries(patches: ReadonlyMap<MarkupId, Record<string, unknown>>) {
    this.local(() => {
      for (const [id, geom] of patches) {
        const cur = this.markups.field<object>(id, "geom");
        if (cur) this.markups.setFields(id, { geom: { ...cur, ...geom } });
      }
    }, false);
  }

  /**
   * Bracket a continuous edit (drag). Every frame of the drag streams to Yjs —
   * so collaborators watch the shape move live — but undo sees one step.
   */
  beginGesture = () => this.undoManager.stopCapturing();
  endGesture = () => this.undoManager.stopCapturing();

  removeMarkups(ids: Iterable<MarkupId>) {
    this.local(() => this.markups.remove(ids));
  }
  removeMarkup = (id: MarkupId) => this.removeMarkups([id]);
  /** Clears drawn markups; hyperlinks stay (they're navigation — remove them with removeLinks). */
  clearPage = (page: number) => this.removeMarkups(this.markupsOnPage(page).filter((m) => m.type !== "hyperlink").map((m) => m.id));

  markup = (id: MarkupId) => this.markups.get(id);

  markupsOnPage(page: number): readonly Markup[] {
    if (!this.byPage) {
      this.byPage = new Map();
      this.z.clear();
      this.markups.all().forEach((m, i) => {
        this.z.set(m.id, i);
        let list = this.byPage!.get(m.page);
        if (!list) this.byPage!.set(m.page, (list = []));
        list.push(m);
      });
    }
    return this.byPage.get(page) ?? EMPTY;
  }

  // ── spatial queries (grid index; O(nearby), not O(sheet)) ────────────────
  private indexFor(page: number) {
    let ix = this.indexes.get(page);
    if (!ix) this.indexes.set(page, (ix = new GridIndex()));
    return ix;
  }

  /** Markups whose bounds intersect `box`, in draw (z) order. For viewport culling. */
  markupsInBox(page: number, box: Box): Markup[] {
    this.markupsOnPage(page); // syncs snapshots + index, builds z
    const out: Markup[] = [];
    this.indexFor(page)
      .query(box)
      .forEach((id) => {
        const m = this.markups.get(id);
        if (m) out.push(m);
      });
    return out.sort((a, b) => (this.z.get(a.id) ?? 0) - (this.z.get(b.id) ?? 0));
  }

  /** Topmost markup under `p` within `tol` PDF units, or null. */
  pickAt(page: number, p: Point, tol: number, filter?: (m: Markup) => boolean): Markup | null {
    const probe = { minX: p.x - tol, minY: p.y - tol, maxX: p.x + tol, maxY: p.y + tol };
    // Candidates by box, then exact geometry test from the top of the z-order down.
    const hits = this.markupsInBox(page, { ...probe, minX: probe.minX - 12, maxX: probe.maxX + 12, minY: probe.minY - 12, maxY: probe.maxY + 12 });
    for (let i = hits.length - 1; i >= 0; i--) if ((!filter || filter(hits[i]!)) && hitTest(hits[i]!, p, tol)) return hits[i]!;
    return null;
  }

  /** How many markups are indexed on a page (diagnostics / tests). */
  indexedCount = (page: number) => {
    this.markupsOnPage(page);
    return this.indexFor(page).size;
  };

  // ── Markups List data: labels, custom fields, columns, comments ─────────
  setLabel(id: MarkupId, label: string) {
    this.local(() => this.markups.setFields(id, { label }), false);
  }

  /** Set one custom-column value on many markups at once (e.g. a whole takeoff group). */
  setField(ids: readonly MarkupId[], columnId: string, value: string | number | null) {
    this.local(() => {
      for (const id of ids) this.markups.items.get(id)?.set(FIELD_PREFIX + columnId, value ?? "");
    }, false);
  }

  columnList = (): readonly CustomColumn[] => this.columns.all();

  addColumn(c: CustomColumn) {
    this.local(() => this.columns.add(c));
  }
  updateColumn(id: string, patch: Partial<Omit<CustomColumn, "id" | "key">>) {
    this.local(() => this.columns.setFields(id, patch));
  }
  removeColumn(id: string) {
    this.local(() => this.columns.remove([id]));
  }

  addComment(c: MarkupComment) {
    this.local(() => this.comments.push([c]));
  }

  /** Comments grouped by markup (cached; rebuilt only when comments change). */
  commentsByMarkup = (): ReadonlyMap<MarkupId, MarkupComment[]> => {
    if (!this.commentsCache) {
      const m = new Map<MarkupId, MarkupComment[]>();
      for (const c of this.comments.toArray()) {
        let list = m.get(c.markupId);
        if (!list) m.set(c.markupId, (list = []));
        list.push(c);
      }
      this.commentsCache = m;
    }
    return this.commentsCache;
  };

  allMarkups = (): readonly Markup[] => this.markups.all();

  // ── status workflow (punch list) ────────────────────────────────────────
  /**
   * Set the status of one or more markups and append a history event to each
   * that actually changed — all in ONE transaction, so peers see status and
   * history arrive together and one Ctrl+Z reverts both.
   * Returns how many markups changed.
   */
  setStatus(ids: readonly MarkupId[], to: MarkupStatus, by: string, at = Date.now()): number {
    let n = 0;
    this.local(() => {
      for (const id of ids) {
        const y = this.markups.items.get(id);
        if (!y || y.get("type") === "hyperlink") continue;
        const from = ((y.get("status") as MarkupStatus | undefined) ?? "none") as MarkupStatus;
        if (from === to) continue;
        const ev: StatusEvent = { id: newId(), by, from, to, at };
        y.set("status", to);
        y.set(HISTORY_PREFIX + ev.id, ev);
        n++;
      }
    });
    return n;
  }

  // ── hyperlinks & the sheet index ────────────────────────────────────────
  sheetIndex = (): ReadonlyMap<number, SheetInfo> => {
    if (!this.sheetCache) {
      const m = new Map<number, SheetInfo>();
      this.sheets.forEach((v, k) => m.set(Number(k), v));
      this.sheetCache = m;
    }
    return this.sheetCache;
  };
  sheet = (page: number): SheetInfo | undefined => this.sheets.get(String(page));

  /**
   * Replace the generated part of the sheet index. Numbers someone typed in by
   * hand ("manual") are never overwritten. Not undoable — it's derived data.
   */
  mergeSheetIndex(entries: ReadonlyMap<number, SheetInfo>) {
    this.doc.transact(() => {
      for (const [page, info] of entries) {
        const cur = this.sheets.get(String(page));
        if (cur?.source === "manual") continue;
        if (!cur || cur.number !== info.number || cur.title !== info.title || cur.source !== info.source) this.sheets.set(String(page), info);
      }
    }, "links");
  }

  /** A person corrects a sheet number (undoable, sticks across re-runs of Batch Link). */
  setSheetNumber(page: number, number: string) {
    this.local(() => {
      if (number.trim()) this.sheets.set(String(page), { ...this.sheets.get(String(page)), number: number.trim(), source: "manual" });
      else this.sheets.delete(String(page));
    });
  }

  linksOnPage = (page: number): HyperlinkMarkup[] => this.markupsOnPage(page).filter((m): m is HyperlinkMarkup => m.type === "hyperlink");

  /** Remove hyperlinks on `pages` (all pages if omitted). Only auto-generated ones unless `all`. */
  removeLinks(pages?: readonly number[], all = false): number {
    const set = pages ? new Set(pages) : null;
    const ids = this.markups
      .all()
      .filter((m) => m.type === "hyperlink" && (!set || set.has(m.page)) && (all || m.origin?.kind === "auto-link"))
      .map((m) => m.id);
    this.removeMarkups(ids);
    return ids.length;
  }

  // ── the PDF file: open / save / page edits ──────────────────────────────
  /** Markups, comments and document data read from the PDF (not undoable, not "unsaved"). */
  importDocument(input: { markups: readonly Markup[]; comments: readonly MarkupComment[]; data: SavedDocData | null }) {
    this.doc.transact(() => {
      for (const m of input.markups) if (!this.markups.has(m.id)) this.markups.add(m);
      if (input.comments.length) this.comments.push([...input.comments]);
      const d = input.data;
      if (d) {
        for (const [k, v] of Object.entries(d.calibrations)) this.calibrations.set(k, v);
        for (const [k, v] of Object.entries(d.sheets)) this.sheets.set(k, v);
        for (const c of d.columns) if (!this.columns.has(c.id)) this.columns.add(c);
      }
    }, IMPORT);
  }

  /** Plain snapshot of everything that gets written into the PDF on Save. */
  snapshot(): SavedDocData & { markups: Markup[]; comments: MarkupComment[] } {
    const calibrations: Record<string, Calibration> = {};
    this.calibrations.forEach((v, k) => (calibrations[k] = v));
    const sheets: Record<string, SheetInfo> = {};
    this.sheets.forEach((v, k) => (sheets[k] = v));
    return {
      markups: [...this.markups.all()],
      comments: this.comments.toArray(),
      calibrations,
      sheets,
      columns: [...this.columns.all()],
    };
  }

  /**
   * Pages were inserted / deleted / moved: `newToOld[i]` is the old index of
   * new page i (null for inserted pages). Markups follow their page (or are
   * removed with it), as do calibrations, sheet numbers and link targets.
   * `extra` are markups that came with inserted pages (already renumbered).
   */
  remapPages(newToOld: readonly (number | null)[], extra: readonly Markup[] = []) {
    const oldToNew = new Map<number, number>();
    newToOld.forEach((o, n) => o !== null && oldToNew.set(o, n));
    this.doc.transact(() => {
      const drop: MarkupId[] = [];
      for (const m of this.markups.all()) {
        const n = oldToNew.get(m.page);
        if (n === undefined) {
          drop.push(m.id);
          continue;
        }
        const y = this.markups.items.get(m.id)!;
        if (n !== m.page) y.set("page", n);
        if (m.type === "hyperlink") {
          const t = oldToNew.get(m.target.page);
          if (t === undefined) drop.push(m.id);
          else if (t !== m.target.page) y.set("geom", { ...(y.get("geom") as object), target: { ...m.target, page: t } });
        }
      }
      this.markups.remove(drop);
      for (const [map, kind] of [
        [this.calibrations, "cal"],
        [this.sheets, "sheet"],
      ] as const) {
        const entries: [string, unknown][] = [];
        (map as Y.Map<unknown>).forEach((v, k) => entries.push([k, v]));
        for (const [k] of entries) (map as Y.Map<unknown>).delete(k);
        for (const [k, v] of entries) {
          const n = oldToNew.get(Number(k));
          if (n !== undefined) (map as Y.Map<unknown>).set(String(n), v);
        }
        void kind;
      }
      for (const m of extra) this.markups.add(m);
    }, PAGES);
    this.undoManager.clear();
    this.changed();
  }

  // ── calibration ─────────────────────────────────────────────────────────
  setCalibration(page: number, c: Calibration) {
    this.local(() => this.calibrations.set(String(page), c));
  }
  calibration(page: number): Calibration | undefined {
    return this.calibrations.get(String(page));
  }

  // ── tool chest ──────────────────────────────────────────────────────────
  /**
   * Make sure a built-in preset exists (e.g. "AI Detection" in a doc seeded
   * before Phase 6). Fixed ids → concurrent calls converge. Not undoable.
   */
  ensurePreset(p: Omit<Preset, "createdAt">): Preset {
    if (!this.presets.has(p.id)) this.doc.transact(() => this.presets.add({ ...p, createdAt: Date.now() }), "seed");
    return this.presets.get(p.id)!;
  }

  presetList = (): readonly Preset[] => this.presets.all();
  preset = (id: PresetId) => this.presets.get(id);

  addPreset(p: Preset) {
    this.local(() => this.presets.add(p));
  }
  updatePreset(id: PresetId, patch: Partial<Pick<Preset, "name" | "group">> & { style?: Partial<MarkupStyle> }) {
    const cur = this.presets.get(id);
    if (!cur) return;
    const { style, ...rest } = patch;
    this.local(() => this.presets.setFields(id, { ...rest, style: style ? { ...cur.style, ...style } : undefined }), false);
  }
  removePreset(id: PresetId) {
    this.local(() => this.presets.remove([id]));
  }
  /** Move a preset to a new index in the chest (slot order). */
  movePreset(id: PresetId, toIndex: number) {
    const arr = this.presets.order.toArray();
    const from = arr.indexOf(id);
    if (from < 0 || from === toIndex) return;
    this.local(() => {
      this.presets.order.delete(from, 1);
      this.presets.order.insert(Math.max(0, Math.min(toIndex, arr.length - 1)), [id]);
    });
  }

  // ── history ─────────────────────────────────────────────────────────────
  undo = () => void this.undoManager.undo();
  redo = () => void this.undoManager.redo();
  canUndo = () => this.undoManager.undoStack.length > 0;
  canRedo = () => this.undoManager.redoStack.length > 0;

  // ── subscription (React via hooks below; canvas via subscribe) ──────────
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getVersion = () => this.version;

  /** The Y.Doc itself is owned (and destroyed) by the collab session. */
  destroy() {
    this.undoManager.destroy();
    this.listeners.clear();
  }
}

const EMPTY: readonly Markup[] = Object.freeze([]);

// ── React hooks: components read Yjs-derived snapshots, never local copies ─
export function useDocVersion(store: DocStore): number {
  return useSyncExternalStore(store.subscribe, store.getVersion);
}
export function useMarkupsOnPage(store: DocStore, page: number): readonly Markup[] {
  return useSyncExternalStore(store.subscribe, () => store.markupsOnPage(page));
}
export function useMarkup(store: DocStore, id: MarkupId | null): Markup | undefined {
  return useSyncExternalStore(store.subscribe, () => (id ? store.markup(id) : undefined));
}
export function useCalibration(store: DocStore, page: number): Calibration | undefined {
  return useSyncExternalStore(store.subscribe, () => store.calibration(page));
}
export function usePresets(store: DocStore): readonly Preset[] {
  return useSyncExternalStore(store.subscribe, store.presetList);
}
export function useColumns(store: DocStore): readonly CustomColumn[] {
  return useSyncExternalStore(store.subscribe, store.columnList);
}
export function useComments(store: DocStore): ReadonlyMap<MarkupId, MarkupComment[]> {
  return useSyncExternalStore(store.subscribe, store.commentsByMarkup);
}
export function useDirty(store: DocStore): boolean {
  return useSyncExternalStore(store.subscribe, store.isDirty);
}
export function useSheetIndex(store: DocStore): ReadonlyMap<number, SheetInfo> {
  return useSyncExternalStore(store.subscribe, store.sheetIndex);
}

export const newId = (): string => crypto.randomUUID();
