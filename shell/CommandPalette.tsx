import { useState } from "react";
import { GROUP_ORDER, getCommands } from "../commands/registry";
import type { Command as Cmd } from "../commands/types";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "../components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/dialog";
import { Kbd } from "../components/ui/kbd";
import { sheetKey } from "../links/sheetRefs";
import { useDocVersion, useSheetIndex } from "../viewer/model/store";
import { CheckIcon, GroupIcon, ToolIcon } from "../viewer/ui/icons";
import { PresetSwatch } from "../viewer/ui/PresetSwatch";
import { isEnabled, useCommandContext, useUi, useWorkspace } from "./WorkspaceContext";

/** Global ⌘K / Ctrl+K palette. Renders the command registry; nothing is hard-coded here. */
export function CommandPalette() {
  const { ui, doc, viewerRef } = useWorkspace();
  const sheets = useSheetIndex(doc);
  const open = useUi((s) => s.modal?.kind === "palette");
  useUi((s) => s.activeTool + (s.activePresetId ?? "") + s.selection.join()); // re-render on tool/selection change
  const numPages = useUi((s) => s.numPages);
  const getCtx = useCommandContext();
  const [search, setSearch] = useState("");
  useDocVersion(doc); // keep enabled-states (Undo, Clear…) fresh while open

  const close = () => {
    ui.getState().closeModal();
    setSearch("");
  };
  const run = (cmd: Cmd) => {
    close();
    // Run after the dialog has released focus back to the canvas.
    requestAnimationFrame(() => cmd.run(getCtx()));
  };

  const ctx = getCtx();
  const commands = open ? getCommands(ctx).filter((c) => !c.hidden) : [];
  const pageNo = /^\d+$/.test(search.trim()) ? Number(search.trim()) : NaN;
  // "a101", "M-2", "A1.0" → matching sheets from the (shared) sheet index.
  const q = sheetKey(search.trim());
  const sheetHits =
    open && q.length >= 2 && /\d/.test(q)
      ? [...sheets].filter(([, s]) => sheetKey(s.number).startsWith(q)).sort((a, b) => a[0] - b[0]).slice(0, 6)
      : [];
  const goTo = (page: number) => {
    close();
    requestAnimationFrame(() => {
      if (!viewerRef.current?.navigateTo(page)) ui.getState().setPage(page);
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="palette" aria-describedby={undefined}>
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <Command loop label="Command palette">
          <CommandInput placeholder="Type a command or search…" value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>No matching commands.</CommandEmpty>

            {((pageNo >= 1 && pageNo <= numPages) || sheetHits.length > 0) && (
              <CommandGroup heading="Go to">
                {sheetHits.map(([page, s]) => (
                  <CommandItem key={`sheet-${page}`} value={`go to sheet ${s.number} ${search}`} onSelect={() => goTo(page)}>
                    <GroupIcon group="Navigate" />
                    <span className="cmd-title">
                      Sheet {s.number}
                      {s.title ? ` — ${s.title}` : ""}
                    </span>
                    <span className="muted small">page {page + 1}</span>
                  </CommandItem>
                ))}
                {pageNo >= 1 && pageNo <= numPages && (
                  <CommandItem value={`go to page ${pageNo}`} onSelect={() => goTo(pageNo - 1)}>
                    <GroupIcon group="Navigate" />
                    <span className="cmd-title">Go to Page {pageNo}</span>
                  </CommandItem>
                )}
              </CommandGroup>
            )}

            {GROUP_ORDER.map((group) => {
              const items = commands.filter((c) => c.group === group);
              if (!items.length) return null;
              return (
                <CommandGroup key={group} heading={group}>
                  {items.map((cmd) => (
                    <CommandItem
                      key={cmd.id}
                      value={cmd.title}
                      keywords={cmd.keywords}
                      disabled={!isEnabled(cmd, ctx)}
                      onSelect={() => run(cmd)}
                    >
                      <CommandIcon cmd={cmd} />
                      <span className="cmd-title">{cmd.title}</span>
                      {cmd.isActive?.(ctx) && <CheckIcon />}
                      {cmd.shortcut && (
                        <CommandShortcut>
                          <Kbd combo={cmd.shortcut} />
                        </CommandShortcut>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

function CommandIcon({ cmd }: { cmd: Cmd }) {
  const { doc } = useWorkspace();
  const preset = cmd.presetId ? doc.preset(cmd.presetId) : undefined;
  if (preset) return <PresetSwatch kind={preset.kind} style={preset.style} size={16} />;
  if (cmd.toolId) return <ToolIcon id={cmd.toolId} />;
  return <GroupIcon group={cmd.group} />;
}
