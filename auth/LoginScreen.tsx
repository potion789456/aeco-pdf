import { useState, type FormEvent } from "react";
import { cx } from "../components/ui/cx";
import { colorFor, rememberedIdentity, ROLES, type Identity, type Role } from "../collab/identity";
import { AuthUnavailable, offlineIdentity, signIn } from "./authClient";

/**
 * Sign-in overlay shown on app load (mock auth: name + role → server-signed JWT).
 * If this browser has signed in before, offers "Continue as …" — and a way to
 * be someone else in this tab, for testing multiplayer in two windows.
 */
export function LoginScreen({ onSignedIn }: { onSignedIn(i: Identity): void }) {
  const remembered = rememberedIdentity();
  const [mode, setMode] = useState<"continue" | "form">(remembered ? "continue" : "form");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("Architect");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const attempt = async (n: string, r: Role, id?: string) => {
    setBusy(true);
    setError(null);
    try {
      onSignedIn(await signIn(n, r, id));
    } catch (e) {
      if (e instanceof AuthUnavailable) setOffline(true);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) void attempt(name.trim(), role);
  };

  return (
    <div className="login-backdrop">
      <div className="login-card glass" role="dialog" aria-labelledby="login-title" data-testid="login">
        <div className="login-brand">
          <span className="login-logo" aria-hidden>
            ▦
          </span>
          <div>
            <h1 id="login-title">AECO Review</h1>
            <p className="muted">Sign in to join live drawing reviews</p>
          </div>
        </div>

        {mode === "continue" && remembered ? (
          <div className="login-body">
            <button
              className="continue-as"
              disabled={busy}
              onClick={() => void attempt(remembered.name, remembered.role, remembered.id)}
              data-testid="continue-as"
            >
              <span className="avatar" style={{ background: colorFor(remembered.id) }}>
                {remembered.name.slice(0, 2).toUpperCase()}
              </span>
              <span className="continue-text">
                <strong>Continue as {remembered.name}</strong>
                <span className="muted">{remembered.role}</span>
              </span>
            </button>
            <button className="link-btn" onClick={() => setMode("form")}>
              Sign in as someone else
            </button>
          </div>
        ) : (
          <form className="login-body" onSubmit={submit}>
            <label className="field">
              <span>Name</span>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Nathan Tan"
                maxLength={60}
                data-testid="login-name"
              />
            </label>
            <div className="field">
              <span>Role</span>
              <div className="role-grid" role="radiogroup" aria-label="Role">
                {ROLES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={role === r}
                    className={cx("role-chip", role === r && "on")}
                    onClick={() => setRole(r)}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <button className="btn primary login-submit" disabled={busy || !name.trim()} data-testid="login-submit">
              {busy ? "Signing in…" : "Sign in"}
            </button>
            {remembered && (
              <button type="button" className="link-btn" onClick={() => setMode("continue")}>
                Back
              </button>
            )}
          </form>
        )}

        {error && (
          <div className={cx("login-note", offline ? "warn" : "error")} role="alert">
            {error}
            {offline && (
              <>
                . You can work offline — markups are saved on this device and sync once the server is back.
                <button
                  className="btn ghost"
                  onClick={() => {
                    const n = mode === "continue" && remembered ? remembered : null;
                    onSignedIn(offlineIdentity(n?.name ?? (name.trim() || "Guest"), n?.role ?? role, n?.id));
                  }}
                  data-testid="continue-offline"
                >
                  Continue offline
                </button>
              </>
            )}
          </div>
        )}
        <p className="login-foot muted">Prototype sign-in: your name and role are shown to collaborators. SSO comes later.</p>
      </div>
    </div>
  );
}
