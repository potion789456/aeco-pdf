import { polygonArea, type Box, type Point } from "../viewer/geometry";
import { markupBounds } from "../viewer/model/markupGeometry";
import { AI_DETECTION_PRESET, AI_ROOM_PRESET } from "../viewer/model/presets";
import { newId, type DocStore } from "../viewer/model/store";
import type { Markup, MarkupOrigin, PolylineMarkup, RectMarkup } from "../viewer/model/types";
import { translateAIBoxToPDFSpace, translatePolygonToPDFSpace, type CropFrame } from "./coords";
import type { AIDetection } from "./visionClient";

/** Author name on every machine-generated markup — filter/group on it in the Markups List. */
export const AI_AUTHOR = "AI Assistant";

export interface InsertOptions {
  page: number;
  frame: CropFrame;
  query: string;
  engine: string;
  requestedBy: string;
  minConfidence?: number;
  /** Skip detections overlapping an existing AI markup for the same query (re-running doesn't duplicate). */
  dedupeIoU?: number;
}

export interface InsertResult {
  ids: string[];
  runId: string;
  skippedLowConfidence: number;
  skippedDuplicates: number;
}

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

function iou(a: Box, b: Box) {
  const ix = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const iy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  const inter = ix * iy;
  const u = (a.maxX - a.minX) * (a.maxY - a.minY) + (b.maxX - b.minX) * (b.maxY - b.minY) - inter;
  return u > 0 ? inter / u : 0;
}

/**
 * Detections (crop pixels) → RectMarkups (PDF points) in the shared Yjs doc.
 *
 *  - styled with the "AI Detection" Tool Chest preset (semi-transparent yellow)
 *  - author "AI Assistant", subject "AI · <Query>", label "<label> · 87%",
 *    origin = { kind, engine, query, confidence, runId, requestedBy }
 *  - ONE transaction: every collaborator sees the whole batch appear at once,
 *    and a single Ctrl+Z removes the run
 *  - re-running a query skips boxes that overlap an existing result (IoU)
 */
export function insertDetections(doc: DocStore, detections: readonly AIDetection[], o: InsertOptions): InsertResult {
  const preset = doc.ensurePreset(AI_DETECTION_PRESET);
  const runId = newId();
  const minConf = o.minConfidence ?? 0.35;
  const q = o.query.trim().toLowerCase();
  const existing = doc
    .markupsOnPage(o.page)
    .filter((m) => m.origin && m.origin.query?.toLowerCase() === q)
    .map(markupBounds);

  const now = Date.now();
  const out: RectMarkup[] = [];
  let low = 0;
  let dup = 0;
  for (const d of detections) {
    if (d.confidence < minConf) {
      low++;
      continue;
    }
    const b = translateAIBoxToPDFSpace(d.box, o.frame);
    if ([...existing, ...out.map(markupBounds)].some((e) => iou(e, b) > (o.dedupeIoU ?? 0.5))) {
      dup++;
      continue;
    }
    const origin: MarkupOrigin = {
      kind: o.engine === "template" ? "template" : "ai-detect",
      engine: o.engine,
      query: q,
      confidence: Math.round(d.confidence * 1000) / 1000,
      runId,
      requestedBy: o.requestedBy,
    };
    out.push({
      id: newId(),
      type: "rect",
      page: o.page,
      author: AI_AUTHOR,
      createdAt: now,
      style: preset.style,
      subject: `AI · ${titleCase(q)}`,
      presetId: preset.id,
      label: `${d.label} · ${Math.round(d.confidence * 100)}%`,
      origin,
      x: b.minX,
      y: b.minY,
      w: b.maxX - b.minX,
      h: b.maxY - b.minY,
    });
  }
  doc.addMarkups(out);
  return { ids: out.map((m) => m.id), runId, skippedLowConfidence: low, skippedDuplicates: dup };
}

/** A traced room (crop-pixel polygon) → closed PolylineMarkup with the "AI Room Area" preset. */
export function insertRoom(
  doc: DocStore,
  polygon: readonly (readonly number[])[],
  o: { page: number; frame: CropFrame; requestedBy: string; engine?: string },
): PolylineMarkup | null {
  const points: Point[] = translatePolygonToPDFSpace(polygon, o.frame);
  if (points.length < 3 || polygonArea(points) < 1) return null;
  const preset = doc.ensurePreset(AI_ROOM_PRESET);
  const m: PolylineMarkup = {
    id: newId(),
    type: "polyline",
    page: o.page,
    author: AI_AUTHOR,
    createdAt: Date.now(),
    style: preset.style,
    subject: "AI · Room",
    presetId: preset.id,
    label: "Room",
    origin: { kind: "ai-room", engine: o.engine ?? "floodfill", runId: newId(), requestedBy: o.requestedBy },
    points,
    closed: true,
  };
  doc.addMarkups([m]);
  return m;
}

/** All markups a run created (for "select results"). */
export const markupsOfRun = (doc: DocStore, page: number, runId: string): Markup[] =>
  doc.markupsOnPage(page).filter((m) => m.origin?.runId === runId);
