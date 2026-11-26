import { useEffect, useState } from "react";
import { isTauri } from "./files";

/** Register the offline service worker (browser builds only). */
export function registerServiceWorker() {
  if (isTauri || !("serviceWorker" in navigator) || import.meta.env.DEV) return;
  const base = import.meta.env.BASE_URL;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch((e) => console.warn("service worker", e));
  });
}

type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };
let deferred: InstallEvent | null = null;
const subs = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallEvent;
    subs.forEach((s) => s());
  });
}

/** Chrome / Edge / Android: a function that shows the install prompt, when available. */
export function useInstallPrompt(): (() => void) | null {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  if (!deferred) return null;
  return () => {
    const e = deferred;
    deferred = null;
    void e?.prompt();
  };
}

/** iPhone / iPad Safari has no install prompt: explain the Share-sheet route. */
export function installHint(): string | null {
  const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone;
  if (standalone) return null;
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1))
    return "To install on iPhone/iPad: tap Share, then “Add to Home Screen”.";
  return null;
}
