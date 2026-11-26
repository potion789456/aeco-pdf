import { useEffect, useRef } from "react";
import { pdfToCropPixel } from "../ai/coords";
import { insertRoom } from "../ai/autoMarkup";
import { extractRegion } from "../ai/regionExtract";
import { segmentRoom } from "../ai/visionClient";
import { MM_PER_UNIT, measureArea } from "../viewer/model/measure";
import { polygonArea } from "../viewer/geometry";
import { useUi, useWorkspace } from "./WorkspaceContext";

/** Widest opening treated as a door (closed for tracing). 1.2 m covers single & most double doors. */
const DOOR_GAP_MM = 1200;
const DPI = 150;
const MAX_SIDE = 3000;

/**
 * Room tool → trace request → vision service → closed "AI Room Area" polygon.
 * The search area is what's on screen, so zoom until the whole room is visible.
 */
export function RoomDetectFlow() {
  const { pdf, doc, session, ui, viewerRef } = useWorkspace();
  const req = useUi((s) => s.roomRequest);
  const busy = useRef(false);

  useEffect(() => {
    if (!req || busy.current) return;
    const view = viewerRef.current?.visiblePdfBox();
    if (!view || view.page !== req.page) return;
    busy.current = true;
    ui.getState().notify("Tracing room…");
    void (async () => {
      try {
        const img = await extractRegion(pdf, view.page, view.box, { dpi: DPI, maxSide: MAX_SIDE });
        const click = pdfToCropPixel(img, req.point);
        // Door-gap width in pixels from the page calibration (1.2 m real); ~30 pt of paper if uncalibrated.
        const cal = doc.calibration(req.page);
        const gapPt = cal ? DOOR_GAP_MM / (cal.realPerPoint * MM_PER_UNIT[cal.unit]) : 30;
        const gapPx = Math.max(6, Math.min(300, gapPt * img.scale));
        const res = await segmentRoom(
          { room: session.room, page: img.page, pdfBox: img.pdfBox, dpi: img.dpi, imagePngBase64: img.base64, click: [click.x, click.y], gapPx },
          await session.getToken(),
        );
        const m = insertRoom(doc, res.polygon, { page: req.page, frame: img, requestedBy: session.user.name });
        if (!m) throw new Error("No room found at that point");
        ui.getState().setTool("pan");
        ui.getState().select([m.id]);
        const area = cal ? ` — ${measureArea(polygonArea(m.points), cal)}` : " — calibrate the page to see its area";
        ui.getState().notify(`Room traced${area}`);
      } catch (e) {
        ui.getState().notify(`Couldn't trace room: ${(e as Error).message}`, "warn");
      } finally {
        busy.current = false;
      }
    })();
  }, [req]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
