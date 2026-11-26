import { useSyncExternalStore } from "react";
import { useStore } from "zustand";
import { cx } from "../components/ui/cx";
import { Tooltip } from "../components/ui/tooltip";
import type { PeerUser } from "../collab/presence";
import { useUi, useWorkspace } from "./WorkspaceContext";

const STATUS_LABEL = {
  connected: "Live",
  connecting: "Connecting…",
  offline: "Offline — saved locally",
  local: "Local only",
} as const;

/** Top-right: connection status, who's here (click to jump to them), tool chest toggle. */
export function PresenceBar() {
  const { session, viewerRef } = useWorkspace();
  const status = useStore(session.state, (s) => s.status);
  const authError = useStore(session.state, (s) => s.authError);
  const peers = useSyncExternalStore(session.presence.subscribe, session.presence.getPeers);
  const page = useUi((s) => s.pageIndex);

  return (
    <div className="presence" data-testid="presence">
      <Tooltip label={authError ? `Server rejected sign-in: ${authError}` : `Room ${session.room}`} side="bottom">
        <span className={cx("conn", `conn-${status}`)} data-testid="conn">
          <span className="conn-dot" />
          {authError ? "Sign-in rejected" : STATUS_LABEL[status]}
        </span>
      </Tooltip>

      <div className="avatars">
        {peers.map((p) => (
          <Tooltip
            key={p.clientId}
            side="bottom"
            label={`${p.user.name} (${p.user.role})${p.tool ? ` · ${p.tool}` : ""}${p.cursor && p.cursor.page !== page ? ` · page ${p.cursor.page + 1}` : ""}`}
          >
            <button
              className="avatar"
              style={{ background: p.user.color }}
              onClick={() => p.cursor && viewerRef.current?.centerOn(p.cursor.page, p.cursor)}
              aria-label={`Go to ${p.user.name}`}
              data-testid="peer-avatar"
            >
              {initials(p.user)}
              {p.cursor && p.cursor.page !== page && <span className="avatar-page">{p.cursor.page + 1}</span>}
            </button>
          </Tooltip>
        ))}
        <Tooltip side="bottom" label={`${session.user.name} · ${session.user.role} (you) — ⌘K › Sign Out`}>
          <span className="avatar self" style={{ background: session.user.color }}>
            {initials(session.user)}
          </span>
        </Tooltip>
      </div>

    </div>
  );
}

const initials = (u: PeerUser) =>
  u.name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
