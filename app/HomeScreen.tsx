import { useEffect, useState } from "react";
import { isTauri, recentFiles, forgetRecent, type RecentFile } from "../platform/files";
import { installHint, useInstallPrompt } from "../platform/pwa";

/** Start screen: open a PDF, reopen a recent one (desktop app), install the app (browser). */
export function HomeScreen({
  name,
  busy,
  error,
  onOpen,
  onOpenRecent,
  onSample,
  onRename,
}: {
  name: string;
  busy: string | null;
  error: string | null;
  onOpen(): void;
  onOpenRecent(path: string): void;
  onSample(): void;
  onRename(): void;
}) {
  const [recent, setRecent] = useState<RecentFile[]>(() => recentFiles());
  useEffect(() => setRecent(recentFiles()), [busy]);
  const install = useInstallPrompt();
  const hint = installHint();

  return (
    <div className="home">
      <div className="home-card glass">
        <div className="home-brand">
          <span className="home-logo" aria-hidden>
            <svg width="30" height="30" viewBox="0 0 32 32">
              <rect x="5" y="3" width="19" height="26" rx="3" fill="#fff" stroke="currentColor" strokeWidth="1.6" />
              <path d="M9 10h11M9 14h11M9 18h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <circle cx="22" cy="22" r="6.5" fill="#facc15" fillOpacity=".85" stroke="#ca8a04" strokeWidth="1.4" />
            </svg>
          </span>
          <div>
            <h1>AECO PDF</h1>
            <p className="muted">View, mark up, measure and sign PDFs.</p>
          </div>
        </div>

        <button className="btn primary home-open" onClick={onOpen} disabled={!!busy} data-testid="home-open">
          {busy ?? "Open PDF…"}
        </button>
        <p className="muted small home-drop">or drop a PDF anywhere</p>
        {error && <p className="error">{error}</p>}

        {recent.length > 0 && (
          <div className="home-recent">
            <h2>Recent</h2>
            <ul>
              {recent.map((r) => (
                <li key={r.path}>
                  <button className="recent-item" onClick={() => onOpenRecent(r.path)} title={r.path}>
                    <span className="recent-name">{r.name}</span>
                    <span className="muted small">{new Date(r.at).toLocaleDateString(undefined, { dateStyle: "medium" })}</span>
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`Remove ${r.name} from recent`}
                    onClick={() => {
                      forgetRecent(r.path);
                      setRecent(recentFiles());
                    }}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="home-foot">
          <button className="link-btn" onClick={onSample} data-testid="home-sample">
            Try a sample drawing
          </button>
          <span className="muted small">
            Signed in as <button className="link-btn" onClick={onRename}>{name}</button>
          </span>
        </div>

        {!isTauri && (install || hint) && (
          <div className="home-install">
            {install ? (
              <button className="btn ghost" onClick={install} data-testid="install-app">
                Install as an app
              </button>
            ) : (
              <p className="muted small">{hint}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** First run: what to call you (shown as the author of your markups). */
export function NameScreen({ initial, onDone }: { initial: string; onDone(name: string): void }) {
  const [name, setName] = useState(initial);
  return (
    <div className="home">
      <form
        className="home-card glass"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onDone(name.trim());
        }}
        data-testid="name-screen"
      >
        <div className="home-brand">
          <div>
            <h1>Welcome</h1>
            <p className="muted">Your name appears as the author of your markups and comments.</p>
          </div>
        </div>
        <label className="field">
          <span>Your name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Nathan Tan" data-testid="name-input" />
        </label>
        <button className="btn primary" disabled={!name.trim()} data-testid="name-continue">
          Continue
        </button>
        <p className="muted small">Everything stays on this device. No account needed.</p>
      </form>
    </div>
  );
}
