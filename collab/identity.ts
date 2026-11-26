import type { PeerUser } from "./presence";

export const ROLES = ["Architect", "Engineer", "Contractor", "Client", "Consultant", "Other"] as const;
export type Role = (typeof ROLES)[number];

/** Who I am in this tab, plus the server-issued token that proves it. */
export interface Identity {
  id: string;
  name: string;
  role: Role;
  /** Signed JWT from POST /auth/login, or null when signed in offline. */
  token: string | null;
  expiresAt: number | null;
}

const KEY = "aeco.identity";

/** Distinct, legible-on-white colours; a user's colour is stable across sessions. */
const COLORS = ["#e11d48", "#2563eb", "#16a34a", "#d97706", "#7c3aed", "#0891b2", "#db2777", "#4f46e5", "#059669"];
export function colorFor(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length]!;
}

export const toPeerUser = (i: Identity): PeerUser => ({ id: i.id, name: i.name, role: i.role, color: colorFor(i.id) });

function read(storage: Storage): Identity | null {
  try {
    const v = JSON.parse(storage.getItem(KEY) ?? "null") as Identity | null;
    return v && typeof v.name === "string" && typeof v.id === "string" ? v : null;
  } catch {
    return null;
  }
}

/**
 * Storage model:
 *  - sessionStorage (per tab): the identity this tab is signed in as — survives reloads silently.
 *  - localStorage (per browser): the last identity used, offered as "Continue as …" in new tabs.
 *    A second window can sign in as someone else, which is how you test multiplayer locally.
 */
export const currentIdentity = (): Identity | null => read(sessionStorage);
export const rememberedIdentity = (): Identity | null => read(localStorage);

export function saveIdentity(i: Identity) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(i));
    localStorage.setItem(KEY, JSON.stringify(i));
  } catch {
    /* storage unavailable — identity lives for this page only */
  }
}

export function clearIdentity() {
  try {
    sessionStorage.removeItem(KEY);
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
