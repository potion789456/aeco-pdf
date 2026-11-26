/**
 * Opening and saving files on every platform we ship to:
 *
 *   Desktop app (Tauri, Windows)   native Open/Save dialogs; Save writes back to the same file
 *   Chrome / Edge on a computer    File System Access API — Save writes back to the same file too
 *   Phones, Safari, Firefox        file picker to open; Save hands the PDF to the share sheet
 *                                  (iPhone: "Save to Files") or downloads it
 */
export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Where a document lives, so Save can write back to it. */
export interface FileRef {
  name: string;
  /** Desktop app: absolute path. */
  path?: string;
  /** Chromium: a writable handle. */
  handle?: FileSystemFileHandle;
}

export interface OpenedFile {
  name: string;
  bytes: ArrayBuffer;
  ref: FileRef;
}

const PDF_TYPES = [{ description: "PDF documents", accept: { "application/pdf": [".pdf"] } }];

type Picker = (o: unknown) => Promise<FileSystemFileHandle[]>;
type SavePicker = (o: unknown) => Promise<FileSystemFileHandle>;
const w = typeof window !== "undefined" ? (window as unknown as { showOpenFilePicker?: Picker; showSaveFilePicker?: SavePicker }) : {};

export const canSaveInPlace = isTauri || typeof w.showSaveFilePicker === "function";

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Ask for one or more PDFs. Returns null if the user cancelled. `fallback` opens the hidden <input type=file>. */
export async function pickPdfs(multiple: boolean, fallback: () => Promise<File[] | null>): Promise<OpenedFile[] | null> {
  if (isTauri) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ multiple, filters: [{ name: "PDF", extensions: ["pdf"] }] });
    if (!picked) return null;
    const paths = (Array.isArray(picked) ? picked : [picked]) as string[];
    return Promise.all(paths.map(readPath));
  }
  if (w.showOpenFilePicker) {
    try {
      const handles = await w.showOpenFilePicker({ multiple, types: PDF_TYPES, excludeAcceptAllOption: false });
      return Promise.all(
        handles.map(async (h) => {
          const f = await h.getFile();
          return { name: f.name, bytes: await f.arrayBuffer(), ref: { name: f.name, handle: h } };
        }),
      );
    } catch (e) {
      if ((e as Error).name === "AbortError") return null;
      // Some embedded browsers expose the API but refuse it: fall through to <input>.
    }
  }
  const files = await fallback();
  if (!files?.length) return null;
  return Promise.all(files.map(fromFile));
}

export async function fromFile(f: File): Promise<OpenedFile> {
  return { name: f.name, bytes: await f.arrayBuffer(), ref: { name: f.name } };
}

/** Desktop app: read a file by path (recent files, "Open with…"). */
export async function readPath(path: string): Promise<OpenedFile> {
  const { readFile } = await import("@tauri-apps/plugin-fs");
  const data = await readFile(path);
  const name = baseName(path);
  return { name, bytes: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer, ref: { name, path } };
}

export type SaveOutcome =
  | { kind: "saved"; ref: FileRef } // written to disk; Save will write here again
  | { kind: "shared" } // handed to the share sheet / downloaded
  | { kind: "cancelled" };

/**
 * Write `bytes`. With a writable `ref` and !saveAs, overwrite it in place;
 * otherwise ask where (desktop), or share / download (phones, other browsers).
 */
export async function saveFile(bytes: Uint8Array, suggestedName: string, ref: FileRef | null, saveAs: boolean): Promise<SaveOutcome> {
  if (isTauri) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    let path = !saveAs ? ref?.path : undefined;
    if (!path) {
      const picked = await save({ defaultPath: ref?.path ? ref.path.replace(/[^\\/]*$/, suggestedName) : suggestedName, filters: [{ name: "PDF", extensions: ["pdf"] }] });
      if (!picked) return { kind: "cancelled" };
      path = picked;
    }
    await writeFile(path, bytes);
    return { kind: "saved", ref: { name: baseName(path), path } };
  }
  if (w.showSaveFilePicker) {
    try {
      let handle = !saveAs ? ref?.handle : undefined;
      if (handle) {
        // Re-confirm write access (Chrome asks once per session).
        const h = handle as FileSystemFileHandle & { requestPermission?(o: unknown): Promise<string> };
        if (h.requestPermission && (await h.requestPermission({ mode: "readwrite" })) !== "granted") handle = undefined;
      }
      handle ??= await w.showSaveFilePicker({ suggestedName, types: PDF_TYPES });
      const out = await handle.createWritable();
      await out.write(bytes as unknown as BufferSource);
      await out.close();
      return { kind: "saved", ref: { name: handle.name, handle } };
    } catch (e) {
      if ((e as Error).name === "AbortError") return { kind: "cancelled" };
      throw e;
    }
  }
  return shareOrDownload(bytes, suggestedName);
}

/** Phones: the share sheet ("Save to Files", AirDrop, email…). Elsewhere: a download. */
export async function shareOrDownload(bytes: Uint8Array, name: string): Promise<SaveOutcome> {
  const file = new File([bytes as BlobPart], name, { type: "application/pdf" });
  const nav = navigator as Navigator & { canShare?(d: unknown): boolean };
  const touch = matchMedia?.("(pointer: coarse)").matches;
  if (touch && nav.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return { kind: "shared" };
    } catch (e) {
      if ((e as Error).name === "AbortError") return { kind: "cancelled" };
    }
  }
  download(bytes, name);
  return { kind: "shared" };
}

export function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Desktop app: a PDF passed on the command line ("Open with…", double-click a .pdf). */
export async function launchFile(): Promise<OpenedFile | null> {
  if (!isTauri) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const path = await invoke<string | null>("opened_file");
    return path ? await readPath(path) : null;
  } catch {
    return null;
  }
}

// ── recent files (desktop app only — browsers can't reopen a path) ───────────
export interface RecentFile {
  name: string;
  path: string;
  at: number;
}
const RECENT_KEY = "aeco.recent";

export function recentFiles(): RecentFile[] {
  if (!isTauri) return [];
  try {
    return (JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as RecentFile[]).filter((r) => r && r.path);
  } catch {
    return [];
  }
}

export function rememberRecent(ref: FileRef) {
  if (!isTauri || !ref.path) return;
  const list = [{ name: ref.name, path: ref.path, at: Date.now() }, ...recentFiles().filter((r) => r.path !== ref.path)].slice(0, 12);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export function forgetRecent(path: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recentFiles().filter((r) => r.path !== path)));
  } catch {
    /* ignore */
  }
}

/** Desktop app: intercept the window close button (unsaved changes). Returns an unsubscribe. */
export async function onWindowClose(shouldBlock: () => boolean, ask: () => void): Promise<() => void> {
  if (!isTauri) {
    const h = (e: BeforeUnloadEvent) => {
      if (shouldBlock()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const unlisten = await getCurrentWindow().onCloseRequested((e: { preventDefault(): void }) => {
    if (shouldBlock()) {
      e.preventDefault();
      ask();
    }
  });
  return unlisten as () => void;
}

export async function closeWindowNow() {
  if (!isTauri) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().destroy();
}

/** Desktop app: show the file name in the window title. */
export async function setWindowTitle(title: string) {
  document.title = title;
  if (!isTauri) return;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setTitle(title);
  } catch {
    /* ignore */
  }
}
