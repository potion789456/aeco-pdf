import { useEffect, useMemo, useRef, useState } from "react";
import type { DocStore } from "../../viewer/model/store";
import { buildRows, type TakeoffRow, type UnitSystem } from "../../viewer/model/takeoff";
import type { Markup } from "../../viewer/model/types";

/**
 * Doc version, but throttled. A drag writes to Yjs every frame; the table
 * doesn't need 60 Hz — ~8 Hz keeps quantities visibly live while leaving the
 * frame budget to the canvas. Leading + trailing, so the final value always lands.
 */
export function useThrottledDocVersion(doc: DocStore, ms = 120): number {
  const [version, setVersion] = useState(doc.getVersion());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    const flush = () => {
      timer = null;
      last = performance.now();
      setVersion(doc.getVersion());
    };
    const unsub = doc.subscribe(() => {
      if (timer) return;
      timer = setTimeout(flush, Math.max(0, ms - (performance.now() - last)));
    });
    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, [doc, ms]);
  return version;
}

/**
 * Takeoff rows for the Markups List, derived from the Yjs doc.
 * Only the component that calls this re-renders on doc changes, and the
 * per-markup WeakMap cache means unchanged markups keep row identity (so
 * memoised <LeafRow>s skip rendering) — a drag re-renders one row.
 */
export function useTakeoffRows(doc: DocStore, units: UnitSystem): readonly TakeoffRow[] {
  const version = useThrottledDocVersion(doc);
  const cache = useRef(new WeakMap<Markup, { key: string; row: TakeoffRow }>());
  return useMemo(
    () =>
      buildRows(
        {
          markups: doc.allMarkups(),
          calibration: (p) => doc.calibration(p),
          columns: doc.columnList(),
          comments: doc.commentsByMarkup(),
          units,
        },
        cache.current,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, units, version],
  );
}
