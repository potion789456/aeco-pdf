import { distance, type Box, type Point } from "../geometry";
import { markupBounds } from "../model/markupGeometry";
import type { DocStore } from "../model/store";
import { geomOf, handlesFor, moveVertex, resize, translate, type BoxHandle, type GeomPatch, type Handle } from "../model/transform";
import type { HyperlinkMarkup, Markup, MarkupId } from "../model/types";
import type { PointerInfo } from "../tools/types";
import type { UiStore } from "../../state/uiStore";

/** What the engine needs from its host (the ViewerController). */
export interface TransformHost {
  store: DocStore;
  ui: UiStore;
  page(): number | null;
  zoom(): number;
  toScreen(p: Point): Point;
  invalidate(): void;
  /** Soft-lock plumbing (awareness). */
  setGrabbing(id: MarkupId | null): void;
  holderOf(id: MarkupId): { user: { name: string } } | undefined;
}

type Drag =
  /** Pressed on a markup; becomes a move once the pointer travels past the slop. */
  | { kind: "pending"; startScreen: Point; startPdf: Point; ids: MarkupId[] }
  | { kind: "move"; startPdf: Point; orig: Map<MarkupId, Markup> }
  | { kind: "resize"; orig: Markup; handle: BoxHandle; start: Box }
  | { kind: "vertex"; orig: Markup; index: number };

const HIT_TOL_PX = 6;
const HANDLE_PX = 7;
const DRAG_SLOP_PX = 3;

export type DownResult = "handled" | "pan";

/**
 * Select / move / resize / reshape for the Select (V) tool.
 *
 *  - Hit-testing goes through DocStore.pickAt → spatial grid → exact geometry,
 *    so it's O(nearby shapes) even on sheets with thousands of markups.
 *  - Every drag frame is written to Yjs (coalesced to one transaction per
 *    animation frame), so collaborators watch the shape move in real time;
 *    DocStore.begin/endGesture make the whole drag a single undo step.
 *  - Transforms are computed from the geometry *at drag start* (not
 *    incrementally), so there's no floating-point drift and a remote edit
 *    mid-drag can't compound.
 *  - Soft lock: while I drag a markup, awareness says `grabbing: id`. If
 *    someone else already holds it, my grab is refused with a notice.
 */
export class TransformEngine {
  private drag: Drag | null = null;
  private pending: Map<MarkupId, GeomPatch> | null = null;
  private raf = 0;
  private contentionWarned = false;
  private lockedId: MarkupId | null = null;

  constructor(private host: TransformHost) {}

  get active() {
    return this.drag !== null && this.drag.kind !== "pending";
  }

  /** The markup id currently being transformed by me (for drawing / lock checks). */
  get grabbedId(): MarkupId | null {
    return this.lockedId;
  }

  // ── pointer protocol ─────────────────────────────────────────────────────
  down(info: PointerInfo): DownResult {
    const { store, ui } = this.host;
    const page = this.host.page();
    if (page === null) return "pan";
    const sel = ui.getState().selection;

    // 1. A handle of the (single) selected markup?
    if (sel.length === 1) {
      const m = store.markup(sel[0]!);
      const h = m && this.handleAt(m, info.screen);
      if (m && h) {
        if (!this.acquire(m.id)) return "handled";
        this.drag =
          h.kind === "box"
            ? { kind: "resize", orig: m, handle: h, start: markupBounds(m) }
            : { kind: "vertex", orig: m, index: h.index };
        return "handled";
      }
    }

    // 2. A markup body? Drawn markups win over (invisible) hyperlinks; a hyperlink
    //    is only *selected* with Alt, or when it's already selected — a plain
    //    click follows it (the ViewerController handles that on pointer-up).
    let hit = store.pickAt(page, info.pdf, HIT_TOL_PX / this.host.zoom(), notLink);
    if (!hit) {
      const link = store.pickAt(page, info.pdf, 1 / this.host.zoom(), isLink);
      if (link && (info.alt || sel.includes(link.id))) hit = link;
    }
    if (!hit) return "pan";
    if (info.shift) {
      ui.getState().toggleSelected(hit.id); // shift-click: add/remove, never drags
      return "handled";
    }
    if (!sel.includes(hit.id)) ui.getState().select([hit.id]);
    this.drag = { kind: "pending", startScreen: info.screen, startPdf: info.pdf, ids: [...ui.getState().selection] };
    return "handled";
  }

  /** Returns true while the engine owns the gesture. */
  move(info: PointerInfo): boolean {
    const d = this.drag;
    if (!d) return false;
    const { store } = this.host;

    if (d.kind === "pending") {
      if (distance(d.startScreen, info.screen) < DRAG_SLOP_PX) return true;
      const orig = new Map<MarkupId, Markup>();
      for (const id of d.ids) {
        const m = store.markup(id);
        if (m) orig.set(id, m);
      }
      if (!orig.size || !this.acquire(d.ids[0]!, d.ids)) {
        this.drag = null;
        return true;
      }
      this.drag = { kind: "move", startPdf: d.startPdf, orig };
      return this.move(info);
    }

    const patches = new Map<MarkupId, GeomPatch>();
    if (d.kind === "move") {
      const dx = info.pdf.x - d.startPdf.x;
      const dy = info.pdf.y - d.startPdf.y;
      d.orig.forEach((m, id) => patches.set(id, translate(m, dx, dy)));
    } else if (d.kind === "resize") {
      patches.set(d.orig.id, resize(d.orig, d.start, d.handle, info.pdf, info.shift));
    } else {
      const g = moveVertex(d.orig, d.index, info.pdf);
      if (g) patches.set(d.orig.id, g);
    }
    this.schedule(patches);
    return true;
  }

  up(): boolean {
    const d = this.drag;
    if (!d) return false;
    this.drag = null;
    if (d.kind !== "pending") this.finish();
    return true;
  }

  /** Esc during a drag: put the shape(s) back where they started. */
  cancel(): boolean {
    const d = this.drag;
    if (!d || d.kind === "pending") return (this.drag = null), false;
    const restore = new Map<MarkupId, GeomPatch>();
    const origs = d.kind === "move" ? [...d.orig.values()] : [d.orig];
    for (const m of origs) restore.set(m.id, geomOf(m));
    this.drag = null;
    this.schedule(restore);
    this.finish();
    return true;
  }

  /**
   * The hyperlink a plain click here would follow: nothing drawn is under the
   * pointer, Alt isn't held, and the link isn't selected (then it's editable).
   */
  linkAt(info: PointerInfo): HyperlinkMarkup | null {
    const page = this.host.page();
    if (page === null || info.alt) return null;
    const { store, ui } = this.host;
    if (store.pickAt(page, info.pdf, HIT_TOL_PX / this.host.zoom(), notLink)) return null;
    const link = store.pickAt(page, info.pdf, 1 / this.host.zoom(), isLink) as HyperlinkMarkup | null;
    return link && !ui.getState().selection.includes(link.id) ? link : null;
  }

  /** Cursor for hovering in Select mode (null = default). */
  cursorAt(info: PointerInfo): string | null {
    if (this.drag?.kind === "move") return "grabbing";
    const { store, ui } = this.host;
    const page = this.host.page();
    if (page === null) return null;
    const sel = ui.getState().selection;
    if (sel.length === 1) {
      const m = store.markup(sel[0]!);
      const h = m && this.handleAt(m, info.screen);
      if (m && h) return this.host.holderOf(m.id) ? "not-allowed" : handleCursor(h, m, this.host.toScreen);
    }
    const hit =
      store.pickAt(page, info.pdf, HIT_TOL_PX / this.host.zoom(), notLink) ??
      store.pickAt(page, info.pdf, 1 / this.host.zoom(), (m) => isLink(m) && (info.alt || sel.includes(m.id)));
    if (!hit) return this.linkAt(info) ? "pointer" : null;
    if (this.host.holderOf(hit.id)) return "not-allowed";
    return sel.includes(hit.id) ? "move" : "pointer";
  }

  /** Awareness changed: warn if a peer grabbed what I'm dragging (simultaneous grab race). */
  peersChanged() {
    if (!this.lockedId || this.contentionWarned) return;
    const other = this.host.holderOf(this.lockedId);
    if (other) {
      this.contentionWarned = true;
      this.host.ui.getState().notify(`${other.user.name} is also editing this markup — the last change wins`, "warn");
    }
  }

  /** A markup I'm dragging was deleted (by a peer or undo) — abandon the drag. */
  pruneMissing() {
    const d = this.drag;
    if (!d) return;
    const ids = d.kind === "pending" ? d.ids : d.kind === "move" ? [...d.orig.keys()] : [d.orig.id];
    if (ids.some((id) => !this.host.store.markup(id))) {
      this.drag = null;
      this.finish();
    }
  }

  // ── internals ────────────────────────────────────────────────────────────
  private handleAt(m: Markup, screen: Point): Handle | null {
    for (const h of handlesFor(m)) if (distance(this.host.toScreen(h.at), screen) <= HANDLE_PX) return h;
    return null;
  }

  /** Take the soft lock, or refuse with a notice if a peer holds any of `ids`. */
  private acquire(primary: MarkupId, ids: MarkupId[] = [primary]): boolean {
    for (const id of ids) {
      const holder = this.host.holderOf(id);
      if (holder) {
        this.host.ui.getState().notify(`${holder.user.name} is editing this markup right now`, "warn");
        return false;
      }
    }
    this.lockedId = primary;
    this.contentionWarned = false;
    this.host.setGrabbing(primary);
    this.host.store.beginGesture();
    return true;
  }

  private schedule(patches: Map<MarkupId, GeomPatch>) {
    this.pending = patches;
    if (!this.raf) this.raf = requestAnimationFrame(() => this.flush());
  }

  /** At most one Yjs transaction per frame, however fast the pointer events arrive. */
  private flush() {
    this.raf = 0;
    const p = this.pending;
    this.pending = null;
    if (p?.size) this.host.store.updateGeometries(p);
  }

  private finish() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.flush();
    this.host.store.endGesture();
    this.host.setGrabbing(null);
    this.lockedId = null;
    this.host.invalidate();
  }
}

const isLink = (m: Markup) => m.type === "hyperlink";
const notLink = (m: Markup) => m.type !== "hyperlink";

/** Resize cursor that matches the handle's on-screen direction (works on rotated sheets). */
function handleCursor(h: Handle, m: Markup, toScreen: (p: Point) => Point): string {
  if (h.kind === "vertex") return "crosshair";
  const b = markupBounds(m);
  const c = toScreen({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });
  const s = toScreen(h.at);
  const deg = ((Math.atan2(s.y - c.y, s.x - c.x) * 180) / Math.PI + 360) % 180;
  if (deg < 22.5 || deg >= 157.5) return "ew-resize";
  if (deg < 67.5) return "nwse-resize";
  if (deg < 112.5) return "ns-resize";
  return "nesw-resize";
}
