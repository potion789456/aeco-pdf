import { saveIdentity, type Identity, type Role } from "../collab/identity";
import { AUTH_URL } from "../config";

export class AuthUnavailable extends Error {}

/**
 * Mock sign-in against the collab server: POST /auth/login → signed JWT.
 * The server (not the browser) holds the signing secret, so the token can't be
 * forged client-side; Hocuspocus verifies it in onAuthenticate on every
 * WebSocket connection. Swapping to real SSO later only changes this function.
 */
export async function signIn(name: string, role: Role, id?: string): Promise<Identity> {
  if (!AUTH_URL) throw new AuthUnavailable("No auth server configured");
  let res: Response;
  try {
    res = await fetch(`${AUTH_URL}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, role, id }),
    });
  } catch {
    throw new AuthUnavailable("Can't reach the review server");
  }
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `Sign-in failed (${res.status})`);
  const data = (await res.json()) as { token: string; expiresAt: number; user: { id: string; name: string; role: Role } };
  const identity: Identity = { ...data.user, token: data.token, expiresAt: data.expiresAt };
  saveIdentity(identity);
  return identity;
}

/** Local-only identity for working offline; the provider will re-authenticate when online. */
export function offlineIdentity(name: string, role: Role, id: string = crypto.randomUUID()): Identity {
  const identity: Identity = { id, name, role, token: null, expiresAt: null };
  saveIdentity(identity);
  return identity;
}

const REFRESH_MARGIN_MS = 60_000;

/**
 * Token getter handed to the Hocuspocus provider. Called on every (re)connect,
 * so an expired or offline-issued identity silently gets a fresh token once
 * the server is reachable — no second login prompt.
 */
export function tokenSource(get: () => Identity, set: (i: Identity) => void) {
  return async (): Promise<string> => {
    const cur = get();
    if (cur.token && cur.expiresAt && cur.expiresAt - Date.now() > REFRESH_MARGIN_MS) return cur.token;
    try {
      const next = await signIn(cur.name, cur.role, cur.id);
      set(next);
      return next.token ?? "";
    } catch {
      return cur.token ?? ""; // server will reject; provider keeps retrying with backoff
    }
  };
}
