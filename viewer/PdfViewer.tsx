import { useLayoutEffect, useRef, useState } from "react";
import { CursorOverlay } from "../collab/CursorOverlay";
import { useWorkspace } from "../shell/WorkspaceContext";
import { ViewerController } from "./ViewerController";

declare global {
  interface Window {
    /** Dev-only handle for poking at the live document from DevTools. */
    __aeco?: unknown;
  }
}

/**
 * The full-bleed canvas stage. React renders the two <canvas> elements (+ the
 * cursor overlay) once and then gets out of the way: the ViewerController
 * subscribes to the UI store and the DocStore directly, and publishes this
 * user's cursor to the collab session.
 */
export function PdfViewer() {
  const { pdf, doc, ui, session, viewerRef, text } = useWorkspace();
  const rootRef = useRef<HTMLDivElement>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement>(null);
  const markupCanvasRef = useRef<HTMLCanvasElement>(null);
  const [viewer, setViewer] = useState<ViewerController | null>(null);

  useLayoutEffect(() => {
    const controller = new ViewerController(
      {
        root: rootRef.current!,
        pdfCanvas: pdfCanvasRef.current!,
        markupCanvas: markupCanvasRef.current!,
        pdf,
        store: doc,
        ui,
        presence: session.presence,
        text,
      },
      { author: session.user.name },
    );
    viewerRef.current = controller;
    setViewer(controller);
    if (import.meta.env.DEV) window.__aeco = { doc, ui, session, viewer: controller };
    return () => {
      controller.destroy();
      viewerRef.current = null;
    };
  }, [pdf, doc, ui, session, viewerRef, text]);

  return (
    <div ref={rootRef} className="stage">
      <canvas ref={pdfCanvasRef} className="layer" />
      <canvas ref={markupCanvasRef} className="layer" data-testid="markup-layer" />
      {viewer && <CursorOverlay viewer={viewer} presence={session.presence} />}
    </div>
  );
}
