import type { DocStore } from "../viewer/model/store";
import type { FlattenPage } from "./flatten";

/** Snapshot the shared doc (plain objects) for Flatten & Export. */
export function collectPages(doc: DocStore, numPages: number): FlattenPage[] {
  const out: FlattenPage[] = [];
  for (let p = 0; p < numPages; p++) {
    const markups = doc.markupsOnPage(p);
    if (markups.length) out.push({ page: p, markups: [...markups], calibration: doc.calibration(p) });
  }
  return out;
}

export const flattenedName = (fileName: string) => `${fileName.replace(/\.pdf$/i, "")} (flattened).pdf`;
