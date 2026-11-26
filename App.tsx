import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmHost, askUnsaved, confirm } from "./app/confirm";
import { DocumentSession } from "./app/documentSession";
import { HomeScreen, NameScreen } from "./app/HomeScreen";
import { tokenSource } from "./auth/authClient";
import { LoginScreen } from "./auth/LoginScreen";
import { clearIdentity, currentIdentity, rememberedIdentity, saveIdentity, type Identity } from "./collab/identity";
import { COLLAB_URL } from "./config";
import { closeWindowNow, fromFile, launchFile, onWindowClose, pickPdfs, readPath, setWindowTitle, type OpenedFile } from "./platform/files";
import { Workspace } from "./shell/Workspace";

type State =
  | { status: "home"; busy: string | null; error: string | null }
  | { status: "ready"; ds: DocumentSession; seq: number };

const LIVE = !!COLLAB_URL;

/** Local (single-user) identity: just a name, remembered on this device. */
function localIdentity(): Identity | null {
  const r = rememberedIdentity();
  return r ? { ...r, token: null, expiresAt: null } : null;
}

export function App() {
  const [identity, setIdentity] = useState<Identity | null>(() => (LIVE ? currentIdentity() : localIdentity()));
  const [renaming, setRenaming] = useState(false);
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const [state, setState] = useState<State>({ status: "home", busy: null, error: null });
  const stateRef = useRef(state);
  stateRef.current = state;
  const fileInput = useRef<HTMLInputElement>(null);
  const pickResolve = useRef<((f: File[] | null) => void) | null>(null);
  const seq = useRef(0);

  /** Hidden <input type=file> as a promise (phones, Safari, Firefox). */
  const inputPicker = useCallback(
    (multiple = false) =>
      new Promise<File[] | null>((resolve) => {
        pickResolve.current?.(null);
        pickResolve.current = resolve;
        const el = fileInput.current!;
        el.multiple = multiple;
        el.click();
      }),
    [],
  );

  /** Close the open document, asking to save first. False if the user cancelled. */
  const closeCurrent = useCallback(async (): Promise<boolean> => {
    const s = stateRef.current;
    if (s.status !== "ready") return true;
    if (s.ds.doc.isDirty()) {
      const choice = await askUnsaved(s.ds.name);
      if (choice === "cancel") return false;
      if (choice === "save") {
        const out = await s.ds.save().catch((e: Error) => (alertError(e), null));
        if (!out || out.kind === "cancelled") return false;
      }
    }
    s.ds.dispose();
    setState({ status: "home", busy: null, error: null });
    void setWindowTitle("AECO PDF");
    return true;
  }, []);

  const openFile = useCallback(
    async (file: OpenedFile) => {
      if (!(await closeCurrent())) return;
      const me = identityRef.current!;
      setState({ status: "home", busy: `Opening ${file.name}…`, error: null });
      try {
        const ds = await DocumentSession.open(file, me, tokenSource(() => identityRef.current ?? me, setIdentity));
        setState({ status: "ready", ds, seq: ++seq.current });
      } catch (e) {
        setState({ status: "home", busy: null, error: `Couldn't open ${file.name}: ${(e as Error).message}` });
      }
    },
    [closeCurrent],
  );

  const pickAndOpen = useCallback(async () => {
    const files = await pickPdfs(false, () => inputPicker(false)).catch((e: Error) => (alertError(e), null));
    if (files?.[0]) await openFile(files[0]);
  }, [openFile, inputPicker]);

  const openSample = useCallback(async () => {
    const res = await fetch(`${import.meta.env.BASE_URL}samples/sample.pdf`);
    if (!res.ok) return setState({ status: "home", busy: null, error: "The sample drawing isn't available." });
    await openFile({ name: "Sample drawing set.pdf", bytes: await res.arrayBuffer(), ref: { name: "Sample drawing set.pdf" } });
  }, [openFile]);

  // Desktop app: a PDF double-clicked in Explorer / "Open with…".
  useEffect(() => {
    if (!identity) return;
    void launchFile().then((f) => f && openFile(f));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!identity]);

  // Unsaved changes: browser "leave page?" prompt / desktop window close.
  useEffect(() => {
    let off: (() => void) | null = null;
    void onWindowClose(
      () => stateRef.current.status === "ready" && (stateRef.current as { ds: DocumentSession }).ds.doc.isDirty(),
      () => void closeCurrent().then((ok) => (ok ? closeWindowNow() : undefined)),
    ).then((u) => (off = u));
    return () => off?.();
  }, [closeCurrent]);

  const signOut = useCallback(async () => {
    if (!(await closeCurrent())) return;
    clearIdentity();
    setIdentity(null);
  }, [closeCurrent]);

  if (!identity || renaming) {
    if (LIVE) return <LoginScreen onSignedIn={setIdentity} />;
    return (
      <NameScreen
        initial={identity?.name ?? ""}
        onDone={(name) => {
          const next: Identity = { id: identity?.id ?? crypto.randomUUID(), name, role: "Other", token: null, expiresAt: null };
          saveIdentity(next);
          setIdentity(next);
          setRenaming(false);
        }}
      />
    );
  }

  return (
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = [...e.dataTransfer.files].find((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
        if (f) void fromFile(f).then(openFile);
      }}
    >
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        data-testid="file-input"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          const r = pickResolve.current;
          pickResolve.current = null;
          if (r) r(files.length ? files : null);
          else if (files[0]) void fromFile(files[0]).then(openFile);
        }}
      />
      {state.status === "ready" ? (
        <Workspace
          key={state.seq}
          ds={state.ds}
          openFile={() => void pickAndOpen()}
          closeFile={() => void closeCurrent()}
          pickFiles={(multiple) => pickPdfs(multiple, () => inputPicker(multiple))}
          signOut={() => void signOut()}
        />
      ) : (
        <HomeScreen
          name={identity.name}
          busy={state.busy}
          error={state.error}
          onOpen={() => void pickAndOpen()}
          onOpenRecent={(path) => void readPath(path).then(openFile, (e: Error) => setState({ status: "home", busy: null, error: `Couldn't open that file: ${e.message}` }))}
          onSample={() => void openSample()}
          onRename={() => (LIVE ? void signOut() : setRenaming(true))}
        />
      )}
      <ConfirmHost />
    </div>
  );
}

function alertError(e: Error) {
  console.error(e);
  void confirm({ title: "Something went wrong", body: e.message, buttons: [{ id: "ok", label: "OK", primary: true }] });
}
