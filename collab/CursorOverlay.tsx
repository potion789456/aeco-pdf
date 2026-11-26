import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type CSSProperties } from "react";
import type { ViewerController } from "../viewer/ViewerController";
import type { Presence } from "./presence";

/**
 * Live cursors of other users, as a DOM layer above the canvases.
 *
 * Remote cursors arrive in PDF user space (page + x/y in points), so a peer
 * zoomed to 800% on a riser detail and you at 25% on the whole masterplan
 * still point at the *same* architectural element: we re-project through
 * OUR camera on every repaint.
 *
 * React renders the list of peers (changes at awareness rate); positions are
 * applied imperatively as CSS transforms so pan/zoom never re-render React.
 *  - awareness update → short linear transition (smooths ~25 Hz network updates)
 *  - camera change    → no transition (cursor stays glued to the drawing)
 * Cursor glyphs are constant screen size, Figma-style.
 */
export function CursorOverlay({ viewer, presence }: { viewer: ViewerController; presence: Presence }) {
  const peers = useSyncExternalStore(presence.subscribe, presence.getPeers);
  const nodes = useRef(new Map<number, HTMLDivElement>());
  const peersRef = useRef(peers);
  peersRef.current = peers;

  const place = useCallback(
    (animate: boolean) => {
      for (const p of peersRef.current) {
        const el = nodes.current.get(p.clientId);
        if (!el) continue;
        const s = p.cursor ? viewer.projectToScreen(p.cursor.page, p.cursor) : null;
        if (!s) {
          el.dataset.visible = "false";
          continue;
        }
        const first = el.dataset.visible !== "true";
        el.style.transition = animate && !first ? "transform 90ms linear" : "none";
        el.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0)`;
        el.dataset.visible = "true";
      }
    },
    [viewer],
  );

  useLayoutEffect(() => place(true), [peers, place]);
  useEffect(() => viewer.onView(() => place(false)), [viewer, place]);

  return (
    <div className="cursor-layer" aria-hidden>
      {peers.map((p) => (
        <div
          key={p.clientId}
          className="peer-cursor"
          data-visible="false"
          data-testid="peer-cursor"
          style={{ "--peer": p.user.color } as CSSProperties}
          ref={(el) => {
            if (el) nodes.current.set(p.clientId, el);
            else nodes.current.delete(p.clientId);
          }}
        >
          <svg width="18" height="20" viewBox="0 0 18 20">
            <path d="M1.5 1.5 16 9.2l-6.4 1.6-3.3 6.2z" fill="var(--peer)" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
          </svg>
          <span className="peer-label">
            {p.user.name}
            {p.tool && <span className="peer-tool">{p.tool}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}
