import { createStore, type StoreApi } from "zustand/vanilla";
import { toPeerUser, type Identity } from "../collab/identity";
import { roomFor } from "../collab/room";
import { createCollabSession, type CollabSession } from "../collab/session";
import { COLLAB_URL } from "../config";
import { collectPages, flattenedName } from "../pdf/exportPdf";
import type { FlattenOptions, FlattenStats } from "../pdf/flatten";
import { simulatePages, type PageOp } from "../pdf/pages";
import { PdfWorker, toBuffer } from "../pdf/pdfClient";
import { canSaveInPlace, rememberRecent, saveFile, type FileRef, type OpenedFile, type SaveOutcome } from "../platform/files";
import { loadLibrary, saveLibrary } from "../state/presetLibrary";
import { DocStore } from "../viewer/model/store";
import type { Markup } from "../viewer/model/types";
import type { PdfDocumentHandle } from "../viewer/pdf/engine";
import { openPdf } from "../viewer/pdf/pdfjsEngine";

export interface DocState {
  name: string;
  ref: FileRef;
  pdf: PdfDocumentHandle;
  /** Bumped whenever `pdf` is replaced (annotations lifted out, pages edited). */
  revision: number;
  busy: string | null;
  /** Annotations found in the file are still being turned into markups. */
  importing: boolean;
}

/**
 * One open PDF file. Owns:
 *  - `base`: the working copy of the file's bytes, minus the annotations we
 *    turned into markups (pdf.js renders `base`; our canvas draws markups);
 *  - the Yjs document (markups etc.) and the pdf.js handle;
 *  - the PDF worker for Save / Export / page edits.
 * Save = base + markups written back as real annotations.
 */
export class DocumentSession {
  readonly state: StoreApi<DocState>;
  readonly session: CollabSession;
  readonly doc: DocStore;
  readonly worker = new PdfWorker();
  private base: ArrayBuffer;
  private disposed = false;
  private unsubLibrary: (() => void) | null = null;

  private constructor(file: OpenedFile, pdf: PdfDocumentHandle, session: CollabSession) {
    this.base = file.bytes;
    this.session = session;
    this.doc = new DocStore(session.doc);
    this.state = createStore<DocState>()(() => ({ name: file.name, ref: file.ref, pdf, revision: 0, busy: null, importing: false }));
  }

  static async open(file: OpenedFile, me: Identity, getToken: () => Promise<string>, onProgress?: (f: number) => void): Promise<DocumentSession> {
    const room = await roomFor({ kind: "data", data: new Uint8Array(file.bytes), name: file.name });
    // pdf.js takes ownership of (detaches) what it's given, so it gets a copy.
    const pdf = await openPdf({ kind: "data", data: new Uint8Array(file.bytes.slice(0)), name: file.name }, (l, t) => onProgress?.(t ? l / t : 0));
    const session = createCollabSession({ room, url: COLLAB_URL, user: toPeerUser(me), getToken, persist: !!COLLAB_URL });
    const ds = new DocumentSession(file, pdf, session);
    const live = !!COLLAB_URL;
    void session.ready.then(() => {
      ds.doc.initialize(live ? undefined : loadLibrary());
      if (!live) ds.unsubLibrary = ds.watchLibrary();
    });
    rememberRecent(file.ref);
    if (!live) void ds.importAnnotations(pdf);
    return ds;
  }

  get pdf() {
    return this.state.getState().pdf;
  }
  get name() {
    return this.state.getState().name;
  }

  /** Lift the file's own editable annotations into markups (in the background, after first paint). */
  private async importAnnotations(pdf: PdfDocumentHandle) {
    if (!(await pdf.hasEditableAnnotations())) return;
    this.state.setState({ importing: true });
    try {
      const r = await this.worker.read(this.base);
      if (this.disposed) return;
      if (r.base) await this.replacePdf(toBuffer(r.base));
      this.doc.importDocument(r);
    } catch (e) {
      console.warn("Couldn't read the PDF's annotations", e);
    } finally {
      this.state.setState({ importing: false });
    }
  }

  private async replacePdf(bytes: ArrayBuffer) {
    const next = await openPdf({ kind: "data", data: new Uint8Array(bytes.slice(0)) });
    if (this.disposed) return void next.destroy();
    this.base = bytes;
    const prev = this.pdf;
    this.state.setState((s) => ({ pdf: next, revision: s.revision + 1 }));
    // Let React swap the viewer over before the old document goes away.
    setTimeout(() => void prev.destroy(), 1000);
  }

  private watchLibrary() {
    let last = this.doc.presetList();
    let t: ReturnType<typeof setTimeout> | null = null;
    return this.doc.subscribe(() => {
      const now = this.doc.presetList();
      if (now === last) return;
      last = now;
      if (t) clearTimeout(t);
      t = setTimeout(() => saveLibrary(this.doc.presetList()), 300);
    });
  }

  // ── save ─────────────────────────────────────────────────────────────────
  /** Bytes of the file as it would be saved now. */
  async render(keepPages?: number[]): Promise<Uint8Array> {
    return this.worker.write(this.base, this.doc.snapshot(), keepPages);
  }

  async save(saveAs = false): Promise<SaveOutcome> {
    const s = this.state.getState();
    this.state.setState({ busy: "Saving…" });
    try {
      const bytes = await this.render();
      const out = await saveFile(bytes, s.name, canSaveInPlace ? s.ref : null, saveAs || !canSaveInPlace);
      if (out.kind === "saved") {
        this.state.setState({ ref: out.ref, name: out.ref.name });
        rememberRecent(out.ref);
      }
      if (out.kind !== "cancelled") this.doc.markClean();
      return out;
    } finally {
      this.state.setState({ busy: null });
    }
  }

  /** Pages [from, to] (0-based) with their markups, as a new PDF. */
  async extract(pages: number[]): Promise<SaveOutcome> {
    const bytes = await this.render(pages);
    const range = pages.length === 1 ? `p${pages[0]! + 1}` : `p${pages[0]! + 1}-${pages[pages.length - 1]! + 1}`;
    return saveFile(bytes, `${this.name.replace(/\.pdf$/i, "")} (${range}).pdf`, null, true);
  }

  async flatten(options: FlattenOptions): Promise<{ outcome: SaveOutcome; stats: FlattenStats; bytes: number }> {
    const { bytes, stats } = await this.worker.flatten(this.base, collectPages(this.doc, this.pdf.numPages), options);
    const outcome = await saveFile(bytes, flattenedName(this.name), null, true);
    return { outcome, stats, bytes: bytes.byteLength };
  }

  // ── page edits ───────────────────────────────────────────────────────────
  /** Rotate / delete / insert / move pages. Markups move with their pages. Not undoable. */
  async editPages(ops: PageOp[], sources: ArrayBuffer[] = []) {
    this.state.setState({ busy: "Updating pages…" });
    try {
      const n = this.pdf.numPages;
      const r = await this.worker.pages(this.base, ops, sources);
      const origins = simulatePages(n, ops, r.sourcePages);
      const extra: Markup[] = [];
      origins.forEach((o, newIndex) => {
        if (o.kind !== "source") return;
        const src = r.sources[o.source];
        for (const m of src?.markups ?? []) if (m.page === o.index) extra.push({ ...m, id: crypto.randomUUID(), page: newIndex });
      });
      await this.replacePdf(toBuffer(r.bytes));
      this.doc.remapPages(
        origins.map((o) => (o.kind === "base" ? o.index : null)),
        extra,
      );
      this.doc.markDirty();
    } finally {
      this.state.setState({ busy: null });
    }
  }

  dispose() {
    this.disposed = true;
    this.unsubLibrary?.();
    this.worker.dispose();
    this.doc.destroy();
    this.session.destroy();
    void this.pdf.destroy();
  }
}
