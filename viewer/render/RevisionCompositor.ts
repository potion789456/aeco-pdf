import type { Camera } from "../camera";
import type { PageRasterizer } from "./PageRasterizer";

export interface OverlayOptions {
  /** 0 = only the current issue, 0.5 = both, 1 = only the revision (the "flash" slider). */
  mix: number;
  /** Colour-code the issues; off = both in grey (multiply). */
  colorize: boolean;
}

/** Current issue → red, revision → green. Under multiply: red × green = black (unchanged). */
export const OLD_COLOR = "#ff0000";
export const NEW_COLOR = "#00ff00";

/**
 * Classic AECO revision overlay ("lightbox"), done with Canvas2D blend modes
 * so it runs on the GPU and costs ~3 full-viewport blits per frame.
 *
 * For each issue, into its own viewport-sized layer:
 *   1. white paper, then the page raster (base + sharp detail, same camera)
 *   2. `saturation` with grey  → desaturate (luminosity kept; colour drawings become grey)
 *   3. `screen` with the tint  → per channel: out = 255 − (255 − v)(255 − C)/255
 *        so white (v=255) stays white and black ink (v=0) becomes exactly C.
 * Then blend the two layers:
 *   main = oldLayer  ⊗(multiply)  newLayer
 *     line in both     → (255,0,0)·(0,255,0) = (0,0,0)   black/dark  = unchanged
 *     only in current  → (255,0,0)·white     = red                    = deleted
 *     only in revision → white·(0,255,0)     = green                  = added
 * The mix slider fades each layer toward white (alpha over paper) so you can
 * cross-fade or "flash" between issues.
 */
export class RevisionCompositor {
  private a = document.createElement("canvas");
  private b = document.createElement("canvas");

  composite(
    ctx: CanvasRenderingContext2D,
    cam: Camera,
    dpr: number,
    current: PageRasterizer,
    revision: PageRasterizer,
    opts: OverlayOptions,
  ) {
    const { width, height } = ctx.canvas;
    const ra = current.pageRect(cam, dpr);
    const rb = revision.pageRect(cam, dpr);
    // Paper = union of both sheets (a revised sheet may differ in size).
    const x0 = Math.min(ra.x, rb.x);
    const y0 = Math.min(ra.y, rb.y);
    const x1 = Math.max(ra.x + ra.w, rb.x + rb.w);
    const y1 = Math.max(ra.y + ra.h, rb.y + rb.h);

    const alphaOld = clamp01(2 * (1 - opts.mix));
    const alphaNew = clamp01(2 * opts.mix);
    this.layer(this.a, width, height, cam, dpr, current, opts.colorize ? OLD_COLOR : null);
    this.layer(this.b, width, height, cam, dpr, revision, opts.colorize ? NEW_COLOR : null);

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.18)";
    ctx.shadowBlur = 12 * dpr;
    ctx.shadowOffsetY = 2 * dpr;
    ctx.fillStyle = "#fff";
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.clip();
    ctx.globalAlpha = alphaOld;
    ctx.drawImage(this.a, 0, 0);
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = alphaNew;
    ctx.drawImage(this.b, 0, 0);
    ctx.restore();
  }

  private layer(
    c: HTMLCanvasElement,
    w: number,
    h: number,
    cam: Camera,
    dpr: number,
    r: PageRasterizer,
    tint: string | null,
  ) {
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const g = c.getContext("2d")!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "#fff";
    g.fillRect(0, 0, w, h);
    r.drawContent(g, cam, dpr);
    g.globalCompositeOperation = "saturation";
    g.fillStyle = "#808080"; // any grey: saturation 0
    g.fillRect(0, 0, w, h);
    if (tint) {
      g.globalCompositeOperation = "screen";
      g.fillStyle = tint;
      g.fillRect(0, 0, w, h);
    }
    g.globalCompositeOperation = "source-over";
  }

  dispose() {
    this.a.width = this.a.height = this.b.width = this.b.height = 0;
  }
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
