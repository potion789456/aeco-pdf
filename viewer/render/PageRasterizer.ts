import type { Camera } from "../camera";
import { RenderCancelled, type PdfPageHandle, type RenderJob } from "../pdf/engine";

/** Longest side of the always-available low-res page image (device px). */
const BASE_MAX_SIDE = 4096;
const BASE_MAX_PIXELS = 12_000_000;
/** Wait for the camera to settle before paying for a sharp re-render. */
const DETAIL_DEBOUNCE_MS = 120;

interface DetailFrame {
  canvas: HTMLCanvasElement;
  cam: Camera; // camera the frame was rendered for
  dpr: number;
}

/**
 * Two-level raster compositor for one page.
 *
 *  1. BASE   – whole page rendered once at a modest resolution. Drawn stretched
 *              under everything, so pan/zoom never shows a blank page.
 *  2. DETAIL – exactly the visible viewport, rendered at full device
 *              resolution after the camera stops moving (debounced,
 *              in-flight renders are cancelled). While the user is still
 *              moving, the previous detail frame is reprojected with
 *              drawImage — a GPU blit, so interaction stays at 60fps even on
 *              sheets that take seconds to rasterize.
 *
 * Phase 2 replaces DETAIL with a tile pyramid (256px tiles per zoom level,
 * LRU-cached ImageBitmaps rendered in a worker pool) — the public API stays.
 */
export class PageRasterizer {
  private base: HTMLCanvasElement | null = null;
  private baseScale = 0;
  private front: DetailFrame | null = null;
  private back = document.createElement("canvas");
  private job: RenderJob | null = null;
  private timer: number | undefined;
  private disposed = false;

  constructor(
    readonly page: PdfPageHandle,
    private onUpdate: () => void,
  ) {
    void this.renderBase();
  }

  private async renderBase() {
    const { width, height } = this.page;
    const scale = Math.min(BASE_MAX_SIDE / Math.max(width, height), Math.sqrt(BASE_MAX_PIXELS / (width * height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(width * scale));
    canvas.height = Math.max(1, Math.floor(height * scale));
    try {
      await this.page.render(canvas, { scale, offsetX: 0, offsetY: 0 }).promise;
    } catch (e) {
      if (!(e instanceof RenderCancelled)) console.error("base render failed", e);
      return;
    }
    if (this.disposed) return;
    this.base = canvas;
    this.baseScale = scale;
    this.onUpdate();
  }

  /** Call whenever the camera or viewport changes. Cheap; work is debounced. */
  requestDetail(cam: Camera, cssW: number, cssH: number, dpr: number) {
    window.clearTimeout(this.timer);
    this.job?.cancel();
    this.job = null;
    // The base image is already sharp enough at overview zoom levels.
    if (this.base && cam.zoom * dpr <= this.baseScale) {
      this.front = null;
      return;
    }
    this.timer = window.setTimeout(() => void this.renderDetail({ ...cam }, cssW, cssH, dpr), DETAIL_DEBOUNCE_MS);
  }

  private async renderDetail(cam: Camera, cssW: number, cssH: number, dpr: number) {
    const target = this.back;
    target.width = Math.max(1, Math.round(cssW * dpr));
    target.height = Math.max(1, Math.round(cssH * dpr));
    const job = this.page.render(target, { scale: cam.zoom * dpr, offsetX: cam.x * dpr, offsetY: cam.y * dpr });
    this.job = job;
    try {
      await job.promise;
    } catch (e) {
      if (!(e instanceof RenderCancelled)) console.error("detail render failed", e);
      return;
    }
    if (this.disposed || this.job !== job) return;
    this.job = null;
    // Swap buffers: the finished frame goes to the front, the old one is reused.
    this.back = this.front?.canvas ?? document.createElement("canvas");
    this.front = { canvas: target, cam, dpr };
    this.onUpdate();
  }

  /** Page rectangle in device px for camera `cam`. */
  pageRect(cam: Camera, dpr: number) {
    return {
      x: cam.x * dpr,
      y: cam.y * dpr,
      w: this.page.width * cam.zoom * dpr,
      h: this.page.height * cam.zoom * dpr,
    };
  }

  /** Composite into `ctx` (whose canvas is cssW×cssH × dpr): paper + shadow + content. */
  draw(ctx: CanvasRenderingContext2D, cam: Camera, dpr: number) {
    const { x, y, w, h } = this.pageRect(cam, dpr);
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.18)";
    ctx.shadowBlur = 12 * dpr;
    ctx.shadowOffsetY = 2 * dpr;
    ctx.fillStyle = "#fff";
    ctx.fillRect(x, y, w, h);
    ctx.restore();
    this.drawContent(ctx, cam, dpr);
  }

  /**
   * Just the page image (base, then the sharp detail frame reprojected to the
   * current camera), clipped to the paper. Used directly by the revision
   * overlay, which paints each issue into its own layer before blending.
   */
  drawContent(ctx: CanvasRenderingContext2D, cam: Camera, dpr: number) {
    const { x: px, y: py, w: pw, h: ph } = this.pageRect(cam, dpr);
    ctx.save();
    // Clipped to the paper so reprojected detail frames (which include
    // off-page pixels) never bleed onto the desk.
    ctx.beginPath();
    ctx.rect(px, py, pw, ph);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    if (this.base) ctx.drawImage(this.base, px, py, pw, ph);

    const f = this.front;
    if (f) {
      // A detail pixel p maps to screen: (p/dpr_f − cam_f)·k + cam, k = zoom/zoom_f
      const k = cam.zoom / f.cam.zoom;
      const dx = (cam.x - f.cam.x * k) * dpr;
      const dy = (cam.y - f.cam.y * k) * dpr;
      const s = (k * dpr) / f.dpr;
      ctx.drawImage(f.canvas, dx, dy, f.canvas.width * s, f.canvas.height * s);
    }
    ctx.restore();
  }

  dispose() {
    this.disposed = true;
    window.clearTimeout(this.timer);
    this.job?.cancel();
    this.page.release();
    // Release GPU/bitmap memory promptly (matters with many 50MB sheets open).
    for (const c of [this.base, this.back, this.front?.canvas]) if (c) c.width = c.height = 0;
    this.base = this.front = null;
  }
}
