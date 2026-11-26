import { HocuspocusProvider } from "@hocuspocus/provider";
import { IndexeddbPersistence } from "y-indexeddb";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { createStore, type StoreApi } from "zustand/vanilla";
import { Presence, type PeerUser } from "./presence";

export type ConnectionStatus = "connecting" | "connected" | "offline" | "local";

export interface SessionState {
  status: ConnectionStatus;
  /** True once the doc has completed its first sync with the server. */
  synced: boolean;
  /** Set when the server rejected our token (onAuthenticate threw). */
  authError: string | null;
}

export interface CollabSession {
  room: string;
  doc: Y.Doc;
  user: PeerUser;
  presence: Presence;
  state: StoreApi<SessionState>;
  /**
   * Resolves once it's safe to run one-time initialisation (seeding presets):
   * after the first server sync, or after a grace period if the server is
   * unreachable (we're local-first — the app must work offline).
   */
  ready: Promise<void>;
  /** Current sign-in JWT (refreshed when needed) — also used to call the vision service. */
  getToken: () => Promise<string>;
  destroy(): void;
}

export interface SessionOptions {
  room: string;
  /** ws(s)://host:port/path of the Hocuspocus server. Empty → local-only. */
  url?: string;
  user: PeerUser;
  /** Called on every (re)connect; returns the JWT the server verifies in onAuthenticate. */
  getToken: () => Promise<string>;
  offlineGraceMs?: number;
  /** Keep a local copy in IndexedDB (live reviews). Off for single-user files: the PDF is the copy. */
  persist?: boolean;
}

/**
 * Network layer. Owns the Y.Doc and everything attached to it:
 *
 *   Y.Doc ─┬─ IndexeddbPersistence   local-first: instant reload, works offline
 *          ├─ HocuspocusProvider     WebSocket sync + awareness (presence)
 *          └─ DocStore (created by the app on top of `doc`)
 *
 * Remote updates arrive with the provider as transaction origin, so the
 * DocStore's UndoManager (tracking LOCAL only) never undoes a colleague's work.
 */
export function createCollabSession({ room, url, user, getToken, offlineGraceMs = 2500, persist = true }: SessionOptions): CollabSession {
  const doc = new Y.Doc();
  const state = createStore<SessionState>()(() => ({
    status: url ? "connecting" : "local",
    synced: false,
    authError: null,
  }));

  let markReady!: () => void;
  const ready = new Promise<void>((r) => (markReady = r));

  const idb = persist && typeof indexedDB !== "undefined" ? new IndexeddbPersistence(`aeco:${room}`, doc) : null;

  let provider: HocuspocusProvider | null = null;
  if (url) {
    provider = new HocuspocusProvider({
      url,
      name: room,
      document: doc,
      token: getToken,
      onStatus: ({ status }) => {
        const s = String(status); // "connecting" | "connected" | "disconnected"
        state.setState({ status: s === "connected" ? "connected" : s === "connecting" ? "connecting" : "offline" });
      },
      onSynced: ({ state: synced }) => {
        state.setState({ synced });
        if (synced) markReady();
      },
      onAuthenticated: () => state.setState({ authError: null }),
      onAuthenticationFailed: ({ reason }) => state.setState({ authError: reason, status: "offline" }),
    });
  }

  // Local-only / unreachable server: initialise after local data has loaded.
  const grace = setTimeout(() => {
    if (!provider) return markReady();
    if (!state.getState().synced) {
      if (state.getState().status !== "connected") state.setState({ status: "offline" });
      markReady();
    }
  }, provider ? offlineGraceMs : 0);
  if (!provider && idb) void idb.whenSynced.then(markReady);

  const presence = new Presence(provider?.awareness ?? new Awareness(doc), user);

  // Closing the tab: drop our cursor immediately instead of waiting for the
  // awareness timeout (~30 s) on everyone else's screen.
  const onPageHide = () => presence.awareness.setLocalState(null);
  window.addEventListener("pagehide", onPageHide);

  return {
    room,
    doc,
    user,
    presence,
    state,
    ready,
    getToken,
    destroy() {
      clearTimeout(grace);
      window.removeEventListener("pagehide", onPageHide);
      presence.destroy();
      provider?.destroy();
      void idb?.destroy();
      doc.destroy();
    },
  };
}
