import { apply, boundsOf, invert, type Box, type Matrix, type Point } from "../viewer/geometry";

/**
 * Everything needed to map crop pixels ⇄ PDF points. A RegionImage satisfies it.
 *
 * How the crop was rendered (regionExtract.ts):
 *   view  = viewTransform · pdf          PDF user space (y-up, unrotated) → view space (y-down, rotated)
 *   pixel = (view − viewBox.min) · scale  so pixel (0,0) is the crop's top-left
 */
export interface CropFrame {
  scale: number;
  viewBox: Box;
  viewTransform: Matrix;
}

/** Crop pixel (u, v) → PDF point. */
export function cropPixelToPdf(frame: CropFrame, u: number, v: number): Point {
  const view = { x: frame.viewBox.minX + u / frame.scale, y: frame.viewBox.minY + v / frame.scale };
  return apply(invert(frame.viewTransform), view);
}

/** PDF point → crop pixel (e.g. a click, for /api/segment-room). */
export function pdfToCropPixel(frame: CropFrame, p: Point): Point {
  const view = apply(frame.viewTransform, p);
  return { x: (view.x - frame.viewBox.minX) * frame.scale, y: (view.y - frame.viewBox.minY) * frame.scale };
}

/**
 * translateAIBoxToPDFSpace — a detection box from the vision service
 * ([x_min, y_min, x_max, y_max] in crop pixels, y down) → an axis-aligned box
 * in absolute PDF points (y up), ready to become a RectMarkup.
 *
 *   1. pixels → view points:  divide by the exact render scale (not dpi/72 rounded,
 *      not width/height ratios — the canvas size was rounded, the scale wasn't)
 *   2. add the crop origin in view space (viewBox.min)
 *   3. view → PDF via the inverse page transform (undoes rotation and the y-flip)
 *   4. take the bounds of all four corners — with a 90°/270° page rotation, the
 *      pixel box's x-extent becomes the PDF box's y-extent
 */
export function translateAIBoxToPDFSpace(box: readonly [number, number, number, number] | readonly number[], frame: CropFrame): Box {
  const [x1, y1, x2, y2] = box as [number, number, number, number];
  return boundsOf([
    cropPixelToPdf(frame, x1, y1),
    cropPixelToPdf(frame, x2, y1),
    cropPixelToPdf(frame, x2, y2),
    cropPixelToPdf(frame, x1, y2),
  ]);
}

/** Polygon in crop pixels ([[x, y], ...]) → PDF points (for room outlines). */
export const translatePolygonToPDFSpace = (poly: readonly (readonly number[])[], frame: CropFrame): Point[] =>
  poly.map(([u, v]) => cropPixelToPdf(frame, u!, v!));
