import { compose, type Matrix, type Point } from "./geometry";

/**
 * The camera is the single source of truth for pan/zoom.
 *
 *   screen (CSS px) = view (pt) · zoom + (x, y)
 *
 * "view space" = the page in PDF points *after* rotation, origin top-left,
 * y-down (what pdf.js calls a PageViewport at scale 1). Every layer — PDF
 * raster, markup canvas, DOM overlays, remote cursors — derives its
 * transform from this one object, which is what keeps them perfectly aligned.
 */
export interface Camera {
  zoom: number;
  x: number;
  y: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 64;

export const cameraMatrix = (c: Camera): Matrix => [c.zoom, 0, 0, c.zoom, c.x, c.y];

/** PDF user space → screen CSS px, given the page's view transform. */
export const pdfToScreenMatrix = (c: Camera, viewTransform: Matrix): Matrix =>
  compose(cameraMatrix(c), viewTransform);

/** Zoom by `factor`, keeping the screen point `anchor` fixed under the cursor. */
export function zoomAt(c: Camera, anchor: Point, factor: number): Camera {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom * factor));
  const k = zoom / c.zoom;
  return { zoom, x: anchor.x - (anchor.x - c.x) * k, y: anchor.y - (anchor.y - c.y) * k };
}

export function fitCamera(pageW: number, pageH: number, viewW: number, viewH: number, margin = 32): Camera {
  const zoom = Math.max(MIN_ZOOM, Math.min((viewW - margin * 2) / pageW, (viewH - margin * 2) / pageH));
  return { zoom, x: (viewW - pageW * zoom) / 2, y: (viewH - pageH * zoom) / 2 };
}

export const camerasEqual = (a: Camera, b: Camera) => a.zoom === b.zoom && a.x === b.x && a.y === b.y;
