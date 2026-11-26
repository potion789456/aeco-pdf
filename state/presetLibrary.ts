import { BUILT_IN_PRESETS } from "../viewer/model/presets";
import type { Preset } from "../viewer/model/types";

/**
 * In the single-user app the Tool Chest belongs to you, not to one PDF: it's
 * kept on this device and loaded into every document you open. (In a live
 * review session the chest is shared through the document instead.)
 */
const KEY = "aeco.toolchest";

export function loadLibrary(): Omit<Preset, "createdAt">[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Preset[] | null;
    if (Array.isArray(v) && v.length) {
      // New built-ins (added in an update) join existing chests.
      const ids = new Set(v.map((p) => p.id));
      return [...v, ...BUILT_IN_PRESETS.filter((p) => !ids.has(p.id))];
    }
  } catch {
    /* fall through */
  }
  return [...BUILT_IN_PRESETS];
}

export function saveLibrary(presets: readonly Preset[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(presets));
  } catch {
    /* ignore */
  }
}
