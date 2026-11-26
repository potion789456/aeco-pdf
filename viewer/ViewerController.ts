import { fitCamera, pdfToScreenMatrix, zoomAt, type Camera } from "./camera";
import { apply, boundsOf, distance, invert, type Box, type Matrix, type Point } from "./geometry";
import { defaultStyleFor } from "./model/presets";
import { newId, type DocStore } from "./model/store";
import type { MarkupStyle } from "./model/types";
import type { PdfDocumentHandle, PdfPageHandle } from "./pdf/engine";
import { drawMarkups, type RemoteSelection } from "./render/drawMarkups";
import { PageRasterizer } from "./render/PageRasterizer";
import { RevisionCompositor } from "./render/RevisionCompositor";
import { markupBounds } from "./model/markupGeometry";
import { TransformEngine } from "./select/TransformEngine";
import { TOOLS } from "./tools";
import type { MarkupStamp, PointerInfo, Tool, ToolContext, ToolId } from "./tools/types";
import type { UiStore } from "../state/uiStore";
import { getSignature } from "../state/signature";
import type { TextIndex } from "./text/textIndex";

export interface ViewerOptions {
  author: string;
}

/** A collaborator as the viewer needs to see them. */
export interface PresencePeer {
  clientId: number;
  user: { name: string; color: string };
  selection: readonly string[];
  grabbing: string | null;
}

/** Two-way link to the awareness layer (implemented by collab/Presence). */
export interface PresenceLink {
  setCursor(cursor: { page: number; x: number; y: number } | null): void;
  setGrabbing(id: string | null): void;
  getPeers(): readonly PresencePeer[];
  holderOf(id: string): PresencePeer | undefined;
  subscribe(fn: () => void): () => void;
}

export interface ViewerDeps {
  root: HTMLElement;
  pdfCanvas: HTMLCanvasElement;
  markupCanvas: HTMLCanvasElement;
  pdf: PdfDocumentHandle;
  /** Shared document (Yjs) — markups, calibrations, tool chest. */
  store: DocStore;
  /** Local UI state (zustand) — active tool/preset, selection, page, modals. */
  ui: UiStore;
  presence?: PresenceLink;
  /** Text lines per page (text highlighting, search). */
  text?: TextIndex;
}

const CLICK_SLOP_PX = 4;
/** How far past the page edge you can scroll before the next/previous page opens (px). */
const FLIP_PX = 140;
/** Keep at least this much of the page on screen while panning (px). */
const KEEP_PX = 72;
const MULTI_CLICK_MS = 400;
/** Above this many markups on a page, draw only what's in the viewport (via the spatial index). */
const CULL_THRESHOLD = 300;

/**
 * The imperative core of the viewer.
 *
 * React owns the chrome (toolbar, dialogs, palette, panels); this class owns
 * the hot path — camera, pointer input, both canvases — so pan/zoom/draw/drag
 * never go through React reconciliation. Everything is repainted in at most
 * one requestAnimationFrame per frame, no matter how many events arrive.
 *
 * Data flow (no React in between):
 *   ui store ──tool / preset / page / selection──▶ controller ──zoom / selection / calibration / notices──▶ ui store
 *   DocStore (Yjs, local + remote edits) ──change──▶ repaint      tools & TransformEngine ──writes──▶ DocStore
 *   pointer ──▶ PresenceLink (cursor, grabbing)                   PresenceLink (peers' selections) ──▶ repaint
 *   camera changes ──▶ onView listeners (cursor overlay)
 *
 * Layer stack inside `root` (bottom → top):
 *   1. pdfCanvas     – PageRasterizer composite (paper + base + detail)
 *   2. markupCanvas  – markups + remote selections + my selection/handles + draft; receives input
 *   3. DOM overlay   – remote cursors (collab/CursorOverlay), positioned via projectToScreen()
 */
export class ViewerController {
  private cam: Camera = { zoom: 1, x: 0, y: 0 };
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private page: PdfPageHandle | null = null;
  private pageToken = 0;
  private raster: PageRasterizer | null = null;
  /** Revision overlay: a second document rendered with the same camera, blended in paint(). */
  private revisionPdf: PdfDocumentHandle | null = null;
  private revisionRaster: PageRasterizer | null = null;
  private revisionToken = 0;
  private compositor: RevisionCompositor | null = null;
  private needsFit = true;
  private pendingFocus: Point | null = null;
  private raf = 0;
  private lastZoomReported = 0;
  private pan: { id: number; last: Point; start: Point; clearOnClick: boolean; link: string | null } | null = null;
  /** Hyperlink under the pointer (highlighted + tooltip). */
  private hoverLink: string | null = null;
  /** Camera to restore when the next page load completes (Back). */
  private pendingCam: Camera | null = null;
  /** After flipping pages by scrolling: show the new page's top (next) or bottom (previous). */
  private pendingAlign: "top" | "bottom" | null = null;
  /** Accumulated scroll past the page edge (positive = past the bottom). */
  private overscroll = { amount: 0, at: 0 };
  /** Active touch points (two-finger pinch / pan). */
  private touches = new Map<number, Point>();
  private pinch: { dist: number; mid: Point } | null = null;
  private readonly text?: TextIndex;
  private engineDrag: number | null = null; // pointerId owned by the TransformEngine
  private spaceHeld = false;
  private hoverCursor: string | null = null;
  private lastDown = { t: 0, x: 0, y: 0, clicks: 0 };
  private cleanups: (() => void)[] = [];
  private viewListeners = new Set<() => void>();
  private desk = "#e7e9ee";
  private pdfCtx: CanvasRenderingContext2D;
  private markupCtx: CanvasRenderingContext2D;
  private readonly root: HTMLElement;
  private readonly pdfCanvas: HTMLCanvasElement;
  private readonly markupCanvas: HTMLCanvasElement;
  private readonly pdf: PdfDocumentHandle;
  private readonly store: DocStore;
  private readonly ui: UiStore;
  private readonly presence?: PresenceLink;
  private readonly engine: TransformEngine;
  /** One long-lived instance per tool; swapping tools never re-allocates. */
  private readonly tools: Record<ToolId, Tool>;
  private tool: Tool;

  constructor(
    deps: ViewerDeps,
    private opts: ViewerOptions,
  ) {
    this.root = deps.root;
    this.pdfCanvas = deps.pdfCanvas;
    this.markupCanvas = deps.markupCanvas;
    this.pdf = deps.pdf;
    this.store = deps.store;
    this.ui = deps.ui;
    this.presence = deps.presence;
    this.text = deps.text;
    this.pdfCtx = this.pdfCanvas.getContext("2d", { alpha: false })!;
    this.markupCtx = this.markupCanvas.getContext("2d")!;
    this.tools = Object.fromEntries(TOOLS.map((t) => [t.id, t.create()])) as Record<ToolId, Tool>;
    this.engine = new TransformEngine({
      store: this.store,
      ui: this.ui,
      page: () => this.page?.index ?? null,
      zoom: () => this.cam.zoom,
      toScreen: (p) => apply(this.pdfToScreen!, p),
      invalidate: this.invalidate,
      setGrabbing: (id) => this.presence?.setGrabbing(id),
      holderOf: (id) => this.presence?.holderOf(id),
    });

    const initial = this.ui.getState();
    this.tool = this.tools[initial.activeTool];
    this.updateCursor();
    this.bindEvents();

    // React to local UI state…
    this.cleanups.push(
      this.ui.subscribe((s, prev) => {
        if (s.activeTool !== prev.activeTool || s.activePresetId !== prev.activePresetId) this.setTool(s.activeTool);
        if (s.pageIndex !== prev.pageIndex) this.loadPage(s.pageIndex);
        if (
          s.selection !== prev.selection ||
          s.toolStyles !== prev.toolStyles ||
          s.revision !== prev.revision ||
          s.showLinks !== prev.showLinks ||
          s.editingText !== prev.editingText ||
          s.search !== prev.search
        )
          this.invalidate();
      }),
    );
    // …to the shared document (local edits, undo, and remote peers)…
    this.cleanups.push(
      this.store.subscribe(() => {
        // A collaborator (or undo) may delete markups I have selected or am dragging.
        const sel = this.ui.getState().selection;
        const alive = sel.filter((id) => this.store.markup(id));
        if (alive.length !== sel.length) this.ui.getState().select(alive);
        this.engine.pruneMissing();
        this.invalidate();
      }),
    );
    // …and to other people's selections / locks.
    if (this.presence)
      this.cleanups.push(
        this.presence.subscribe(() => {
          this.engine.peersChanged();
          this.invalidate();
        }),
      );
    // A pending text highlight needs the page's text: repaint when it arrives.
    if (this.text) this.cleanups.push(this.text.onLoad((page) => page === this.page?.index && this.invalidate()));
    this.loadPage(initial.pageIndex);
  }

  // ── public API (commands & overlays call these) ─────────────────────────
  /** Cancels an in-progress gesture (drawing or transform). False if there was nothing to cancel. */
  cancelGesture(): boolean {
    if (this.engine.cancel()) return true;
    if (!this.tool.hasPending()) return false;
    this.tool.cancel();
    this.invalidate();
    return true;
  }

  setOptions(opts: Partial<ViewerOptions>) {
    this.opts = { ...this.opts, ...opts };
  }

  fit() {
    if (!this.page || !this.cssW) return;
    this.setCamera(fitCamera(this.page.width, this.page.height, this.cssW, this.cssH));
  }

  zoomBy(factor: number) {
    this.setCamera(zoomAt(this.cam, { x: this.cssW / 2, y: this.cssH / 2 }, factor));
  }

  zoomTo(zoom: number) {
    this.zoomBy(zoom / this.cam.zoom);
  }

  /**
   * PDF-space point on `page` → CSS px in the stage, or null if that page isn't
   * the one on screen. This is how DOM overlays (remote cursors) stay glued to
   * the drawing at any zoom.
   */
  projectToScreen(page: number, p: Point): Point | null {
    const m = this.pdfToScreen;
    return m && this.page?.index === page ? apply(m, p) : null;
  }

  /** Screen box (CSS px) of PDF-space points on `page`, or null if that page isn't shown. */
  screenBox(page: number, pts: readonly Point[]): { x0: number; y0: number; x1: number; y1: number } | null {
    const m = this.pdfToScreen;
    if (!m || this.page?.index !== page) return null;
    const b = boundsOf(pts.map((p) => apply(m, p)));
    return { x0: b.minX, y0: b.minY, x1: b.maxX, y1: b.maxY };
  }

  /** Screen (CSS px) → PDF space on the current page. */
  toPdfPoint(s: Point): Point | null {
    const m = this.pdfToScreen;
    return m ? apply(invert(m), s) : null;
  }

  get zoomLevel() {
    return this.cam.zoom;
  }

  /** Called after every repaint (camera, page or content changed). */
  onView(fn: () => void): () => void {
    this.viewListeners.add(fn);
    return () => void this.viewListeners.delete(fn);
  }

  /**
   * Load (or clear) a second issue of the drawing set to overlay on this one.
   * Page N of the revision is compared with page N of the current set.
   */
  setRevision(pdf: PdfDocumentHandle | null) {
    this.revisionRaster?.dispose();
    this.revisionRaster = null;
    this.revisionPdf = pdf;
    if (pdf) {
      this.compositor ??= new RevisionCompositor();
      if (this.page) this.loadRevisionPage(this.page.index);
    } else {
      this.compositor?.dispose();
      this.compositor = null;
    }
    this.invalidate();
  }

  private loadRevisionPage(index: number) {
    const pdf = this.revisionPdf;
    const token = ++this.revisionToken;
    this.revisionRaster?.dispose();
    this.revisionRaster = null;
    if (!pdf || index >= pdf.numPages) return this.invalidate();
    void pdf.getPage(index).then((page) => {
      if (token !== this.revisionToken || pdf !== this.revisionPdf) return;
      this.revisionRaster = new PageRasterizer(page, () => this.invalidate());
      this.revisionRaster.requestDetail(this.cam, this.cssW, this.cssH, this.dpr);
      this.invalidate();
    });
  }

  /**
   * Select-and-show from the Markups List: switch page if needed, centre the
   * markup, and zoom out just enough if it wouldn't fit on screen.
   */
  focusMarkup(id: string) {
    const m = this.store.markup(id);
    if (!m) return;
    const b = markupBounds(m);
    const centre = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    if (this.page?.index !== m.page) return this.centerOn(m.page, centre);
    const tl = apply(this.pdfToScreen!, { x: b.minX, y: b.maxY });
    const br = apply(this.pdfToScreen!, { x: b.maxX, y: b.minY });
    const w = Math.abs(br.x - tl.x);
    const h = Math.abs(br.y - tl.y);
    const fit = Math.min((this.cssW * 0.8) / Math.max(w, 1), (this.cssH * 0.8) / Math.max(h, 1));
    if (fit < 1) this.cam = zoomAt(this.cam, { x: this.cssW / 2, y: this.cssH / 2 }, fit);
    this.centerNow(centre);
  }

  /**
   * The part of the current page visible on screen, in PDF points (clipped to
   * the page). The AI features use it as "search what I'm looking at".
   */
  visiblePdfBox(): { page: number; box: Box } | null {
    if (!this.page || !this.pdfToScreen) return null;
    const inv = invert(this.pdfToScreen);
    const view = boundsOf(
      [
        { x: 0, y: 0 },
        { x: this.cssW, y: 0 },
        { x: 0, y: this.cssH },
        { x: this.cssW, y: this.cssH },
      ].map((p) => apply(inv, p)),
    );
    const pageInv = invert(this.page.viewTransform);
    const sheet = boundsOf(
      [
        { x: 0, y: 0 },
        { x: this.page.width, y: 0 },
        { x: 0, y: this.page.height },
        { x: this.page.width, y: this.page.height },
      ].map((p) => apply(pageInv, p)),
    );
    const box = {
      minX: Math.max(view.minX, sheet.minX),
      minY: Math.max(view.minY, sheet.minY),
      maxX: Math.min(view.maxX, sheet.maxX),
      maxY: Math.min(view.maxY, sheet.maxY),
    };
    if (box.maxX - box.minX < 1 || box.maxY - box.minY < 1) return null;
    return { page: this.page.index, box };
  }

  // ── hyperlinks & navigation history ─────────────────────────────────────
  /** Follow a hyperlink: remember where we are (for Back), then open the target sheet. */
  followLink(id: string): boolean {
    const m = this.store.markup(id);
    if (!m || m.type !== "hyperlink") return false;
    const target = m.target.page;
    if (target < 0 || target >= this.pdf.numPages) {
      this.ui.getState().notify(`Sheet ${m.target.sheet} isn't in this file`, "warn");
      return false;
    }
    return this.navigateTo(target);
  }

  /** Open `page` (fit to screen), pushing the current view onto the Back stack. */
  navigateTo(page: number): boolean {
    if (!this.page || page === this.page.index) return false;
    this.ui.getState().pushNav({ page: this.page.index, cam: { ...this.cam } });
    this.hoverLink = null;
    this.ui.getState().setPage(page);
    return true;
  }

  /** Back to the view before the last followed link (same page, same zoom and position). */
  goBack(): boolean {
    const e = this.ui.getState().popNav();
    if (!e) return false;
    if (this.page?.index === e.page) {
      this.setCamera(e.cam);
      return true;
    }
    this.pendingCam = e.cam;
    this.ui.getState().setPage(e.page);
    return true;
  }

  /** Jump to `page` and centre `p` (used by "go to collaborator"). */
  centerOn(page: number, p: Point) {
    if (this.page?.index === page) return this.centerNow(p);
    this.pendingFocus = p;
    this.ui.getState().setPage(page);
  }

  destroy() {
    this.pageToken++;
    cancelAnimationFrame(this.raf);
    this.engine.cancel();
    this.presence?.setCursor(null);
    this.cleanups.forEach((c) => c());
    this.viewListeners.clear();
    this.raster?.dispose();
    this.revisionRaster?.dispose();
    this.compositor?.dispose();
  }

  // ── state-driven internals ──────────────────────────────────────────────
  private setTool(id: ToolId) {
    this.tool.cancel();
    this.engine.cancel();
    this.tool = this.tools[id];
    this.hoverCursor = null;
    this.updateCursor();
    this.invalidate();
  }

  private loadPage(index: number) {
    const token = ++this.pageToken; // ignore stale loads when paging quickly
    void this.pdf.getPage(index).then((page) => {
      if (token === this.pageToken) this.setPage(page);
    });
  }

  private setPage(page: PdfPageHandle) {
    if (page === this.page) return;
    this.tool.cancel();
    this.engine.cancel();
    this.raster?.dispose();
    this.page = page;
    this.hoverLink = null;
    this.raster = new PageRasterizer(page, () => this.invalidate());
    if (this.revisionPdf) this.loadRevisionPage(page.index);
    this.needsFit = true;
    this.fitIfReady();
    this.invalidate();
    // Text for highlight / search: fetched in the background once the page is up.
    const idx = page.index;
    setTimeout(() => this.page?.index === idx && this.text?.peek(idx), 400);
  }

  /** Style + provenance for new markups: active preset → my tool override → tool default. */
  private stamp(draft = false): MarkupStamp {
    const { activeTool, activePresetId, toolStyles } = this.ui.getState();
    const preset = activePresetId ? this.store.preset(activePresetId) : undefined;
    const style: MarkupStyle =
      preset?.style ?? (toolStyles as Record<string, MarkupStyle>)[activeTool] ?? defaultStyleFor(activeTool);
    return {
      id: draft ? "draft" : newId(),
      page: this.page!.index,
      author: this.opts.author,
      createdAt: Date.now(),
      style,
      subject: preset?.name,
      presetId: preset?.id,
    };
  }

  // ── camera & painting ───────────────────────────────────────────────────
  private get pdfToScreen(): Matrix | null {
    return this.page ? pdfToScreenMatrix(this.cam, this.page.viewTransform) : null;
  }

  private setCamera(cam: Camera) {
    this.cam = cam;
    this.raster?.requestDetail(cam, this.cssW, this.cssH, this.dpr);
    this.revisionRaster?.requestDetail(cam, this.cssW, this.cssH, this.dpr);
    this.invalidate();
  }

  private centerNow(p: Point) {
    const s = this.projectToScreen(this.page!.index, p);
    if (s) this.setCamera({ ...this.cam, x: this.cam.x + this.cssW / 2 - s.x, y: this.cam.y + this.cssH / 2 - s.y });
  }

  private fitIfReady() {
    if (this.needsFit && this.page && this.cssW > 0) {
      this.needsFit = false;
      if (this.pendingCam) {
        this.setCamera(this.pendingCam);
        this.pendingCam = null;
      } else if (this.pendingAlign) {
        // Scrolled onto a new page: same zoom, page centred horizontally, top or bottom edge in view.
        const z = this.cam.zoom;
        const w = this.page.width * z;
        const h = this.page.height * z;
        const x = w <= this.cssW ? (this.cssW - w) / 2 : this.cam.x;
        const y = this.pendingAlign === "top" ? 24 : this.cssH - h - 24;
        this.setCamera({ zoom: z, x, y });
      } else this.fit();
      this.pendingAlign = null;
      if (this.pendingFocus) {
        this.centerNow(this.pendingFocus);
        this.pendingFocus = null;
      }
    }
  }

  invalidate = () => {
    if (!this.raf) this.raf = requestAnimationFrame(this.paint);
  };

  /** Markups to draw this frame: all of them, or only those in view on dense sheets. */
  private visibleMarkups(page: number, toScreen: Matrix) {
    const all = this.store.markupsOnPage(page);
    if (all.length <= CULL_THRESHOLD) return all;
    const inv = invert(toScreen);
    const corners = [
      { x: 0, y: 0 },
      { x: this.cssW, y: 0 },
      { x: 0, y: this.cssH },
      { x: this.cssW, y: this.cssH },
    ].map((p) => apply(inv, p));
    const pad = 24 / this.cam.zoom; // include strokes/labels just off-screen
    const b = boundsOf(corners);
    return this.store.markupsInBox(page, { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad });
  }

  private paint = () => {
    this.raf = 0;
    const { dpr } = this;

    const p = this.pdfCtx;
    p.setTransform(1, 0, 0, 1, 0, 0);
    p.fillStyle = this.desk;
    p.fillRect(0, 0, this.pdfCanvas.width, this.pdfCanvas.height);
    const rev = this.ui.getState().revision;
    if (this.raster && this.revisionRaster && this.compositor && rev) {
      this.compositor.composite(p, this.cam, dpr, this.raster, this.revisionRaster, rev);
    } else {
      this.raster?.draw(p, this.cam, dpr);
    }

    const m = this.markupCtx;
    m.setTransform(1, 0, 0, 1, 0, 0);
    m.clearRect(0, 0, this.markupCanvas.width, this.markupCanvas.height);
    const toScreen = this.pdfToScreen;
    if (this.page && toScreen) {
      const idx = this.page.index;
      const remote: RemoteSelection[] = (this.presence?.getPeers() ?? [])
        .filter((peer) => peer.selection.length)
        .map((peer) => ({ name: peer.user.name, color: peer.user.color, ids: peer.selection, grabbing: peer.grabbing }));
      drawMarkups(m, {
        toScreen,
        zoom: this.cam.zoom,
        dpr,
        markups: this.visibleMarkups(idx, toScreen),
        calibration: this.store.calibration(idx),
        draft: this.tool.draft(this.toolContext()),
        selection: this.tool.id === "pan" ? this.ui.getState().selection : [],
        remote,
        hoverLink: this.tool.id === "pan" ? this.hoverLink : null,
        showLinks: this.ui.getState().showLinks,
        sheetName: (p) => this.store.sheet(p)?.number,
        editingId: this.ui.getState().editingText,
        ...this.searchHitsFor(idx),
      });
    }

    if (this.cam.zoom !== this.lastZoomReported) {
      this.lastZoomReported = this.cam.zoom;
      this.ui.getState().setZoom(this.cam.zoom);
    }
    this.viewListeners.forEach((l) => l());
  };

  private searchHitsFor(page: number) {
    const s = this.ui.getState().search;
    if (!s?.hits.length) return {};
    const onPage: Point[][] = [];
    let active = -1;
    s.hits.forEach((h, i) => {
      if (h.page !== page) return;
      if (i === s.active) active = onPage.length;
      onPage.push(...h.quads);
    });
    return { searchHits: onPage, activeHit: active };
  }

  /** Centre a search hit (switching page if needed). */
  showHit(page: number, quad: readonly Point[]) {
    const c = { x: quad.reduce((a, p) => a + p.x, 0) / quad.length, y: quad.reduce((a, p) => a + p.y, 0) / quad.length };
    this.centerOn(page, c);
  }

  // ── input ───────────────────────────────────────────────────────────────
  private toolContext(): ToolContext {
    const toScreen = this.pdfToScreen!;
    const toPdf = invert(toScreen);
    const page = this.page!.index;
    return {
      page,
      store: this.store,
      stamp: (draft) => this.stamp(draft),
      toScreen: (pt) => apply(toScreen, pt),
      toPdf: (pt) => apply(toPdf, pt),
      invalidate: this.invalidate,
      requestCalibration: (a, b) => this.ui.getState().requestCalibration(page, a, b),
      requestRoom: (p) => this.ui.getState().requestRoom(page, p),
      textLines: () => this.text?.peek(page) ?? null,
      editText: (id) => {
        const u = this.ui.getState();
        u.setTool("pan");
        u.select([id]);
        u.startTextEdit(id);
      },
      selectAfterCreate: (id) => {
        const u = this.ui.getState();
        u.setTool("pan");
        u.select([id]);
      },
      signature: () => getSignature(),
      requestSignature: () => this.ui.getState().openSignaturePad(true),
    };
  }

  /**
   * Pan by (dx, dy) screen px, keeping part of the page on screen. Pushing
   * past the top/bottom edge accumulates "overscroll"; past FLIP_PX the
   * previous/next page opens — continuous-scroll feel, one page in memory.
   */
  private panBy(dx: number, dy: number) {
    if (!this.page) return;
    const z = this.cam.zoom;
    const w = this.page.width * z;
    const h = this.page.height * z;
    let x = this.cam.x + dx;
    let y = this.cam.y + dy;
    // A page that fits on an axis stays put on it (scrolling just flips pages, like
    // Acrobat's single-page view); a bigger one may scroll until KEEP_PX of margin shows.
    const clamp = (v: number, cur: number, size: number, view: number) =>
      size <= view ? cur : Math.min(Math.max(v, view - size - KEEP_PX), KEEP_PX);
    const cx = clamp(x, this.cam.x, w, this.cssW);
    const cy = clamp(y, this.cam.y, h, this.cssH);
    const pushed = cy - y; // >0: tried to scroll further down than allowed (page moving up)
    x = cx;
    y = cy;
    this.setCamera({ zoom: z, x, y });
    const now = performance.now();
    if (Math.abs(pushed) > 0.5 && Math.sign(pushed) === Math.sign(this.overscroll.amount || pushed) && now - this.overscroll.at < 600) {
      this.overscroll.amount += pushed;
    } else this.overscroll.amount = Math.abs(pushed) > 0.5 ? pushed : 0;
    this.overscroll.at = now;
    const idx = this.page.index;
    if (this.overscroll.amount > FLIP_PX && idx < this.pdf.numPages - 1) {
      this.overscroll.amount = 0;
      this.flipTo(idx + 1, "top");
    } else if (this.overscroll.amount < -FLIP_PX && idx > 0) {
      this.overscroll.amount = 0;
      this.flipTo(idx - 1, "bottom");
    }
  }

  private flipTo(page: number, align: "top" | "bottom") {
    this.pendingAlign = align;
    this.ui.getState().setPage(page);
  }

  private pointerInfo(e: PointerEvent | MouseEvent): PointerInfo | null {
    const toScreen = this.pdfToScreen;
    if (!toScreen) return null;
    const r = this.root.getBoundingClientRect();
    const screen = { x: e.clientX - r.left, y: e.clientY - r.top };
    return { screen, pdf: apply(invert(toScreen), screen), shift: e.shiftKey, alt: e.altKey, clicks: 1 };
  }

  /**
   * Our own multi-click counter: PointerEvent.detail is 0 in Chromium, so we
   * can't rely on it for double-click-to-finish (polylines).
   */
  private pinchState(): { dist: number; mid: Point } | null {
    const [a, b] = [...this.touches.values()];
    if (!a || !b) return null;
    return { dist: distance(a, b), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }

  private countClicks(e: PointerEvent, screen: Point): number {
    const now = e.timeStamp;
    const l = this.lastDown;
    const clicks =
      now - l.t < MULTI_CLICK_MS && Math.hypot(screen.x - l.x, screen.y - l.y) < CLICK_SLOP_PX * 1.5 ? l.clicks + 1 : 1;
    this.lastDown = { t: now, x: screen.x, y: screen.y, clicks };
    return clicks;
  }

  private updateCursor() {
    this.markupCanvas.style.cursor = this.pan
      ? "grabbing"
      : this.spaceHeld
        ? "grab"
        : this.tool.id === "pan"
          ? (this.hoverCursor ?? "grab")
          : this.tool.cursor;
  }

  private bindEvents() {
    const c = this.markupCanvas;
    const on = <K extends keyof HTMLElementEventMap>(
      el: HTMLElement | Window,
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      o?: AddEventListenerOptions,
    ) => {
      el.addEventListener(type, fn as EventListener, o);
      this.cleanups.push(() => el.removeEventListener(type, fn as EventListener, o));
    };

    // Size canvases to the container in *device* pixels (crisp on HiDPI).
    const ro = new ResizeObserver(() => {
      const r = this.root.getBoundingClientRect();
      this.cssW = r.width;
      this.cssH = r.height;
      this.dpr = window.devicePixelRatio || 1;
      this.desk = getComputedStyle(this.root).getPropertyValue("--desk").trim() || this.desk;
      for (const cv of [this.pdfCanvas, this.markupCanvas]) {
        cv.width = Math.max(1, Math.round(r.width * this.dpr));
        cv.height = Math.max(1, Math.round(r.height * this.dpr));
      }
      this.fitIfReady();
      this.raster?.requestDetail(this.cam, this.cssW, this.cssH, this.dpr);
      this.revisionRaster?.requestDetail(this.cam, this.cssW, this.cssH, this.dpr);
      this.paint(); // synchronous: avoids a blank flash after resize clears the canvases
    });
    ro.observe(this.root);
    this.cleanups.push(() => ro.disconnect());

    const startPan = (e: PointerEvent, info: PointerInfo, clearOnClick: boolean, link: string | null = null) => {
      e.preventDefault();
      this.pan = { id: e.pointerId, last: info.screen, start: info.screen, clearOnClick, link };
      this.updateCursor();
    };

    on(c, "pointerdown", (e) => {
      const info = this.pointerInfo(e);
      if (!info) return;
      if (e.pointerType === "touch") {
        this.touches.set(e.pointerId, info.screen);
        if (this.touches.size === 2) {
          // Second finger: abandon whatever the first one started and pinch instead.
          this.pan = null;
          if (this.engineDrag !== null) {
            this.engineDrag = null;
            this.engine.cancel();
          }
          this.tool.cancel();
          this.pinch = this.pinchState();
          c.setPointerCapture(e.pointerId);
          this.invalidate();
          return;
        }
        if (this.touches.size > 2) return;
      }
      if (e.button === 0) info.clicks = this.countClicks(e, info.screen);
      c.setPointerCapture(e.pointerId);

      if (e.button === 1 || (e.button === 0 && this.spaceHeld)) return startPan(e, info, false);
      if (e.button !== 0) return;
      if (this.tool.id === "pan") {
        // Double-click a text box or note to edit its text.
        if (info.clicks >= 2 && this.page) {
          const hit = this.store.pickAt(this.page.index, info.pdf, 6 / this.cam.zoom, (m) => m.type === "text" || m.type === "note");
          if (hit) {
            this.engine.cancel();
            this.engineDrag = null;
            this.ui.getState().select([hit.id]);
            this.ui.getState().startTextEdit(hit.id);
            return;
          }
        }
        // Select tool: handles → body (select / move) → empty space (pan; click clears).
        if (this.engine.down(info) === "handled") {
          this.engineDrag = e.pointerId;
          this.invalidate();
        } else {
          // Pressing on a hyperlink still pans if you drag; a click (no drag) follows it on release.
          startPan(e, info, !e.shiftKey, this.engine.linkAt(info)?.id ?? null);
        }
        return;
      }
      this.tool.down?.(info, this.toolContext());
    });

    on(c, "pointermove", (e) => {
      const info = this.pointerInfo(e);
      if (!info) return;
      if (e.pointerType === "touch" && this.touches.has(e.pointerId)) {
        this.touches.set(e.pointerId, info.screen);
        if (this.pinch) {
          const next = this.pinchState();
          if (next) {
            const k = next.dist / Math.max(1, this.pinch.dist);
            const zoomed = zoomAt(this.cam, this.pinch.mid, k);
            this.setCamera({ ...zoomed, x: zoomed.x + next.mid.x - this.pinch.mid.x, y: zoomed.y + next.mid.y - this.pinch.mid.y });
            this.pinch = next;
          }
          return;
        }
      }
      this.presence?.setCursor({ page: this.page!.index, x: info.pdf.x, y: info.pdf.y });
      if (this.pan && e.pointerId === this.pan.id) {
        const dx = info.screen.x - this.pan.last.x;
        const dy = info.screen.y - this.pan.last.y;
        this.pan.last = info.screen;
        this.panBy(dx, dy);
      } else if (this.engineDrag === e.pointerId) {
        this.engine.move(info);
      } else if (this.tool.id === "pan") {
        const link = this.engine.linkAt(info)?.id ?? null;
        if (link !== this.hoverLink) {
          this.hoverLink = link;
          this.invalidate();
        }
        const cursor = this.engine.cursorAt(info);
        if (cursor !== this.hoverCursor) {
          this.hoverCursor = cursor;
          this.updateCursor();
        }
      } else {
        this.tool.move?.(info, this.toolContext());
      }
    });

    const end = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        this.touches.delete(e.pointerId);
        if (this.pinch) {
          if (this.touches.size < 2) this.pinch = null;
          return;
        }
      }
      const info = this.pointerInfo(e);
      if (this.pan && e.pointerId === this.pan.id) {
        const { clearOnClick, start, link } = this.pan;
        this.pan = null;
        this.updateCursor();
        const click = !!info && distance(start, info.screen) < CLICK_SLOP_PX;
        if (click && link) {
          this.followLink(link);
          return;
        }
        // Click (not drag) on empty paper in Select mode clears the selection.
        if (clearOnClick && click) this.ui.getState().select([]);
        return;
      }
      if (this.engineDrag === e.pointerId) {
        this.engineDrag = null;
        this.engine.up();
        return;
      }
      if (info && e.button === 0) this.tool.up?.(info, this.toolContext());
    };
    on(c, "pointerup", end);
    on(c, "pointercancel", (e) => {
      this.touches.delete(e.pointerId);
      if (this.touches.size < 2) this.pinch = null;
      this.pan = null;
      this.engineDrag = null;
      this.cancelGesture();
    });
    on(c, "pointerleave", () => {
      this.presence?.setCursor(null);
      if (this.hoverLink) {
        this.hoverLink = null;
        this.invalidate();
      }
    });
    on(c, "contextmenu", (e) => {
      e.preventDefault();
      this.cancelGesture();
    });

    // Wheel must be non-passive so we can preventDefault the browser zoom/scroll.
    on(
      c,
      "wheel",
      (e) => {
        e.preventDefault();
        const info = this.pointerInfo(e);
        if (!info) return;
        const lineScale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.cssH : 1;
        const dx = e.deltaX * lineScale;
        const dy = e.deltaY * lineScale;
        // ctrlKey is also how browsers report trackpad pinch.
        if (e.ctrlKey || e.metaKey || (this.ui.getState().wheelMode === "zoom" && !e.shiftKey)) {
          const intensity = e.ctrlKey && e.deltaMode === 0 ? 0.01 : 0.0015;
          this.setCamera(zoomAt(this.cam, info.screen, Math.exp(-dy * intensity)));
        } else {
          const [px, py] = e.shiftKey && dx === 0 ? [dy, 0] : [dx, dy];
          this.panBy(-px, -py);
        }
      },
      { passive: false },
    );

    // Registered before the global hotkey listener, so tools get first refusal
    // (e.g. Backspace removes a polyline vertex instead of deleting the selection).
    on(window, "keydown", (e) => {
      if (isTyping(e) || this.ui.getState().modal) return;
      if (e.code === "Space") {
        e.preventDefault();
        if (!this.spaceHeld) {
          this.spaceHeld = true;
          this.updateCursor();
        }
        return;
      }
      if (this.page && this.tool.key?.(e, this.toolContext())) e.preventDefault();
    });
    on(window, "keyup", (e) => {
      if (e.code === "Space") {
        this.spaceHeld = false;
        this.updateCursor();
      }
    });
  }
}

export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
}
