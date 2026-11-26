import type { Awareness } from "y-protocols/awareness";
import type { PresenceLink } from "../viewer/ViewerController";

export interface PeerUser {
  id: string;
  name: string;
  role: string;
  color: string;
}

/** Cursor position in PDF user space on a given page — zoom-independent. */
export interface CursorState {
  page: number;
  x: number;
  y: number;
}

/** What each client publishes through the awareness protocol. */
export interface PresenceState {
  user: PeerUser;
  cursor: CursorState | null;
  /** Human label of the tool/preset in use, shown next to the cursor. */
  tool: string | null;
  /** Markup ids this user has selected (drawn as a box in their colour for everyone else). */
  selection: string[];
  /** Markup id this user is actively dragging right now — the soft lock. */
  grabbing: string | null;
}

export interface Peer extends PresenceState {
  clientId: number;
}

/** Max cursor broadcast rate. 40 ms ≈ 25 Hz — smooth with CSS interpolation, light on the wire. */
const CURSOR_INTERVAL_MS = 40;

/**
 * Thin, typed wrapper over a Yjs Awareness instance.
 * - Writes: throttled cursor + tool label for this client.
 * - Reads: a referentially-stable `Peer[]` (everyone except us) for React.
 * Awareness is ephemeral (never persisted, never in undo history).
 */
export class Presence implements PresenceLink {
  private peers: Peer[] = [];
  private listeners = new Set<() => void>();
  private pendingCursor: CursorState | null | undefined;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly awareness: Awareness,
    readonly self: PeerUser,
  ) {
    awareness.setLocalState({ user: self, cursor: null, tool: null, selection: [], grabbing: null } satisfies PresenceState);
    awareness.on("change", this.onChange);
    this.rebuild();
  }

  get clientId() {
    return this.awareness.clientID;
  }

  private onChange = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
    // Our own cursor moves fire "change" too — don't re-render peers for those.
    const me = this.awareness.clientID;
    if ([...added, ...updated, ...removed].some((id) => id !== me)) this.rebuild();
  };

  private rebuild() {
    const me = this.awareness.clientID;
    const next: Peer[] = [];
    this.awareness.getStates().forEach((state, clientId) => {
      const s = state as Partial<PresenceState>;
      if (clientId !== me && s.user)
        next.push({
          clientId,
          user: s.user,
          cursor: s.cursor ?? null,
          tool: s.tool ?? null,
          selection: s.selection ?? [],
          grabbing: s.grabbing ?? null,
        });
    });
    next.sort((a, b) => a.clientId - b.clientId);
    this.peers = next;
    this.listeners.forEach((l) => l());
  }

  // ── writes ───────────────────────────────────────────────────────────────
  setCursor(cursor: CursorState | null) {
    this.pendingCursor = cursor;
    if (this.timer) return; // trailing edge will send the latest position
    this.flushCursor();
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.pendingCursor !== undefined) this.flushCursor();
    }, CURSOR_INTERVAL_MS);
  }

  private flushCursor() {
    if (this.pendingCursor === undefined) return;
    this.awareness.setLocalStateField("cursor", this.pendingCursor);
    this.pendingCursor = undefined;
  }

  setTool(label: string | null) {
    this.awareness.setLocalStateField("tool", label);
  }

  setSelection(ids: readonly string[]) {
    this.awareness.setLocalStateField("selection", [...ids]);
  }

  /** Announce (or release) the soft lock on a markup while dragging it. */
  setGrabbing(id: string | null) {
    this.flushCursor(); // make sure peers see where we grabbed it
    this.awareness.setLocalStateField("grabbing", id);
  }

  /** The peer currently dragging `id`, if any. */
  holderOf(id: string): Peer | undefined {
    return this.peers.find((p) => p.grabbing === id);
  }

  // ── reads (useSyncExternalStore-compatible) ─────────────────────────────
  getPeers = (): readonly Peer[] => this.peers;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  destroy() {
    if (this.timer) clearTimeout(this.timer);
    this.awareness.off("change", this.onChange);
    this.awareness.setLocalState(null); // tell peers we left immediately
    this.listeners.clear();
  }
}
