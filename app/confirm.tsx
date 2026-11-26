import { useSyncExternalStore } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";

/**
 * Promise-based "unsaved changes" / confirmation dialog that works anywhere
 * (home screen, window close, inside a document) — rendered once by <ConfirmHost/>.
 */
export interface ConfirmRequest {
  title: string;
  body: string;
  buttons: { id: string; label: string; primary?: boolean; danger?: boolean }[];
}
type Pending = ConfirmRequest & { resolve(id: string): void };

let current: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function confirm(req: ConfirmRequest): Promise<string> {
  current?.resolve("cancel");
  return new Promise((resolve) => {
    current = { ...req, resolve };
    emit();
  });
}

/** "Save changes to X?" → "save" | "discard" | "cancel" */
export const askUnsaved = (name: string) =>
  confirm({
    title: `Save changes to “${name}”?`,
    body: "Your markups will be lost if you don't save them.",
    buttons: [
      { id: "cancel", label: "Cancel" },
      { id: "discard", label: "Don't save", danger: true },
      { id: "save", label: "Save", primary: true },
    ],
  }) as Promise<"save" | "discard" | "cancel">;

export function ConfirmHost() {
  const req = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => current,
  );
  const done = (id: string) => {
    const r = current;
    current = null;
    emit();
    r?.resolve(id);
  };
  return (
    <Dialog open={!!req} onOpenChange={(o) => !o && done("cancel")}>
      <DialogContent className="dialog">
        {req && (
          <div className="dialog-form" data-testid="confirm">
            <DialogTitle>{req.title}</DialogTitle>
            <DialogDescription>{req.body}</DialogDescription>
            <div className="actions">
              {req.buttons.map((b) => (
                <button
                  key={b.id}
                  className={b.primary ? "btn primary" : b.danger ? "btn ghost danger" : "btn ghost"}
                  onClick={() => done(b.id)}
                  data-testid={`confirm-${b.id}`}
                  autoFocus={b.primary}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
