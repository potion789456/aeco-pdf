import type { Tool } from "./types";

/** Panning itself is handled by the viewer (it owns the camera); this tool just selects the mode. */
export function createPanTool(): Tool {
  return { id: "pan", cursor: "grab", hasPending: () => false, cancel() {}, draft: () => null };
}
