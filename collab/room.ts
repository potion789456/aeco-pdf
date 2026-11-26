import type { PdfSource } from "../viewer/pdf/engine";

/**
 * Collaboration room for a drawing. By default it's derived from the PDF's
 * bytes (SHA-256), so everyone who opens the *same sheet set* lands in the same
 * room with no link-sharing step — and a revised issue (new bytes) gets a fresh
 * room. `?room=…` overrides (e.g. to share markups across revisions).
 */
export async function roomFor(source: PdfSource): Promise<string> {
  const override = new URLSearchParams(location.search).get("room");
  if (override) return override;
  const bytes = source.kind === "data" ? source.data : new TextEncoder().encode(source.url);
  // Call this BEFORE handing the bytes to pdf.js — it transfers (detaches) them to its worker.
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `pdf-${hex.slice(0, 32)}`;
}
