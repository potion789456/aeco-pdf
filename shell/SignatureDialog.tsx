import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { getSignature, normaliseStrokes, setSignature } from "../state/signature";
import type { Point } from "../viewer/geometry";
import { useUi, useWorkspace } from "./WorkspaceContext";

/** Draw your signature once (finger, pen or mouse); it's kept on this device for the Sign tool. */
export function SignatureDialog() {
  const { ui } = useWorkspace();
  const modal = useUi((s) => (s.modal?.kind === "signature" ? s.modal : null));
  return (
    <Dialog open={!!modal} onOpenChange={(o) => !o && ui.getState().closeModal()}>
      <DialogContent className="dialog signature-dialog" aria-describedby={undefined}>
        {modal && <Pad thenPlace={modal.thenPlace} />}
      </DialogContent>
    </Dialog>
  );
}

function Pad({ thenPlace }: { thenPlace: boolean }) {
  const { ui } = useWorkspace();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const current = useRef<Point[] | null>(null);
  const had = !!getSignature();

  const redraw = (list: Point[][]) => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of list) {
      ctx.beginPath();
      s.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      if (s.length === 1) ctx.lineTo(s[0]!.x + 0.1, s[0]!.y);
      ctx.stroke();
    }
  };

  useEffect(() => {
    const c = canvas.current!;
    const dpr = window.devicePixelRatio || 1;
    const r = c.getBoundingClientRect();
    c.width = Math.round(r.width * dpr);
    c.height = Math.round(r.height * dpr);
    redraw([]);
  }, []);

  const pos = (e: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const save = () => {
    if (!strokes.length) return;
    setSignature(normaliseStrokes(strokes));
    ui.getState().closeModal();
    if (thenPlace) {
      ui.getState().setTool("signature");
      ui.getState().notify("Signature saved — click where it goes");
    } else ui.getState().notify("Signature saved");
  };

  return (
    <div className="dialog-form">
      <DialogTitle>{had ? "Change your signature" : "Create your signature"}</DialogTitle>
      <DialogDescription>Sign in the box with your finger, a pen or the mouse. It's saved on this device only.</DialogDescription>
      <canvas
        ref={canvas}
        className="sig-pad"
        data-testid="signature-pad"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          current.current = [pos(e)];
          redraw([...strokes, current.current]);
        }}
        onPointerMove={(e) => {
          if (!current.current) return;
          current.current.push(pos(e));
          redraw([...strokes, current.current]);
        }}
        onPointerUp={() => {
          const done = current.current;
          current.current = null;
          if (done) setStrokes((s) => [...s, done]);
        }}
        onPointerCancel={() => {
          current.current = null;
          redraw(strokes);
        }}
      />
      <div className="actions">
        <button
          className="btn ghost"
          onClick={() => {
            setStrokes([]);
            redraw([]);
          }}
        >
          Clear
        </button>
        <span className="spacer" />
        <button className="btn ghost" onClick={() => ui.getState().closeModal()}>
          Cancel
        </button>
        <button className="btn primary" onClick={save} disabled={!strokes.length} data-testid="signature-save">
          Save signature
        </button>
      </div>
    </div>
  );
}
