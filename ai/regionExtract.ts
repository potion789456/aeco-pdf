import { apply, boundsOf, type Box, type Matrix } from "../viewer/geometry";
import type { PdfDocumentHandle } from "../viewer/pdf/engine";

export interface RegionImage {
  /** PNG of the drawing only (no markups), rendered fresh from the PDF — not a screenshot. */
  blob: Blob;
  /** Same image as base64 (no "data:" prefix) — the payload for the Phase 6 vision service. */
  base64: string;
  dataUrl: string;
  width: number;
  height: number;
  /** Effective resolution after the pixel cap. */
  dpi: number;
  page: number;
  /** Region in PDF user space (points) — lets the AI service map detections back onto the sheet. */
  pdfBox: Box;
  /** Exact device px per PDF point used for the render (dpi / 72 before rounding). */
  scale: number;
  /** The crop's extent in *view* space (points, page rotation applied, y-down). Pixel (0,0) = (viewBox.minX, viewBox.minY). */
  viewBox: Box;
  /** The page's PDF → view transform at scale 1 (rotation + y-flip). Needed to map pixels back exactly. */
  viewTransform: Matrix;
}

export interface ExtractOptions {
  /** Target resolution. 200 dpi resolves 1:100 door swings & outlet symbols comfortably. */
  dpi?: number;
  /** Cap on the longest side, to keep payloads sane for huge regions. */
  maxSide?: number;
}

/**
 * Crop & Extract: render exactly `pdfBox` of `page` into its own canvas.
 *
 * We re-render from the PDF vectors instead of cropping the on-screen canvas,
 * so the result is independent of the user's zoom, contains no markups or
 * selection chrome, and is sharp at the requested dpi.
 *   view  = viewTransform · pdf   (rotation + y-flip)
 *   pixel = view · s − viewMin · s,   s = dpi / 72
 */
export async function extractRegion(
  pdf: PdfDocumentHandle,
  page: number,
  pdfBox: Box,
  { dpi = 200, maxSide = 4096 }: ExtractOptions = {},
): Promise<RegionImage> {
  const handle = await pdf.getPage(page);
  const view = boundsOf(
    [
      { x: pdfBox.minX, y: pdfBox.minY },
      { x: pdfBox.maxX, y: pdfBox.minY },
      { x: pdfBox.maxX, y: pdfBox.maxY },
      { x: pdfBox.minX, y: pdfBox.maxY },
    ].map((p) => apply(handle.viewTransform, p)),
  );
  const wPt = view.maxX - view.minX;
  const hPt = view.maxY - view.minY;
  if (wPt < 1 || hPt < 1) throw new Error("Region is too small to extract");
  const scale = Math.min(dpi / 72, maxSide / Math.max(wPt, hPt));

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(wPt * scale));
  canvas.height = Math.max(1, Math.round(hPt * scale));
  await handle.render(canvas, { scale, offsetX: -view.minX * scale, offsetY: -view.minY * scale }).promise;

  const dataUrl = canvas.toDataURL("image/png");
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("toBlob failed"))), "image/png"));
  canvas.width = canvas.height = 0; // free the bitmap now; we keep the encoded copies
  return {
    blob,
    dataUrl,
    base64: dataUrl.slice(dataUrl.indexOf(",") + 1),
    width: Math.round(wPt * scale),
    height: Math.round(hPt * scale),
    dpi: Math.round(scale * 72),
    page,
    pdfBox,
    scale,
    viewBox: view,
    viewTransform: handle.viewTransform,
  };
}

/**
 * The request body Phase 6 will POST to the vision service (e.g. FastAPI
 * `/detect`). Defined now so the client/server contract is fixed early.
 */
export interface DetectionRequest {
  room: string;
  page: number;
  pdfBox: Box;
  dpi: number;
  imagePngBase64: string;
  /** What to find, e.g. "doors", "smoke detectors", "server racks". */
  query: string;
  /** Optional exemplar crop ("find more like this") for few-shot / template matching. */
  exemplarPngBase64?: string;
  /** "claude" = zero-shot vision model; "template" = exact exemplar matching (free, offline). */
  provider?: "auto" | "claude" | "template";
  minConfidence?: number;
}

export const toDetectionRequest = (
  room: string,
  img: RegionImage,
  query = "",
  extra: Partial<Pick<DetectionRequest, "exemplarPngBase64" | "provider" | "minConfidence">> = {},
): DetectionRequest => ({
  room,
  page: img.page,
  pdfBox: img.pdfBox,
  dpi: img.dpi,
  imagePngBase64: img.base64,
  query,
  ...extra,
});
