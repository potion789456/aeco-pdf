import { VISION_URL } from "../config";
import type { Box } from "../viewer/geometry";
import type { DetectionRequest } from "./regionExtract";

/** One detection, in crop pixels of the image that was sent. */
export interface AIDetection {
  box: [number, number, number, number];
  label: string;
  confidence: number;
  source: string;
}

export interface DetectResponse {
  detections: AIDetection[];
  imageWidth: number;
  imageHeight: number;
  provider: string;
  model: string | null;
  tiles: number;
  elapsedMs: number;
  usage?: { inputTokens: number; outputTokens: number } | null;
}

export interface SegmentRequest {
  room: string;
  page: number;
  pdfBox: Box;
  dpi: number;
  imagePngBase64: string;
  /** Click in crop pixels. */
  click: [number, number];
  /** Door openings narrower than this (px) are treated as closed. */
  gapPx?: number;
}

export interface SegmentResponse {
  polygon: [number, number][];
  areaPx: number;
  perimeterPx: number;
  imageWidth: number;
  imageHeight: number;
}

export class VisionError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function post<T>(path: string, body: unknown, token: string, signal?: AbortSignal): Promise<T> {
  if (!VISION_URL) throw new VisionError("AI features are disabled (VITE_VISION_URL is empty)", 0);
  let res: Response;
  try {
    res = await fetch(`${VISION_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new VisionError("Can't reach the vision service — is services/vision running?", 0);
  }
  if (!res.ok) {
    const detail = (await res.json().catch(() => null))?.detail;
    const msg = typeof detail === "string" ? detail : Array.isArray(detail) ? "Invalid request" : `Vision service error ${res.status}`;
    throw new VisionError(msg, res.status);
  }
  return (await res.json()) as T;
}

/** POST /api/detect — the JWT is the same one the collab server issued. */
export const detect = (req: DetectionRequest, token: string, signal?: AbortSignal) =>
  post<DetectResponse>("/api/detect", req, token, signal);

/** POST /api/segment-room */
export const segmentRoom = (req: SegmentRequest, token: string, signal?: AbortSignal) =>
  post<SegmentResponse>("/api/segment-room", req, token, signal);
