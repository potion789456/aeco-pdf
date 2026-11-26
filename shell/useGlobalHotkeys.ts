import { useEffect } from "react";
import { getCommands } from "../commands/registry";
import { matchesCombo } from "../commands/shortcuts";
import { isTyping } from "../viewer/ViewerController";
import { isEnabled, useCommandContext } from "./WorkspaceContext";

/**
 * One window-level keydown listener that dispatches to the command registry
 * (static commands + one per Tool Chest preset, so "1"–"9" pick presets).
 * - Skips events already handled (Radix dialogs preventDefault Esc when they
 *   close, so Esc-to-close-palette never also drops your tool).
 * - While typing or while a modal is open, only `allowInModal` commands fire.
 */
export function useGlobalHotkeys() {
  const getCtx = useCommandContext();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const ctx = getCtx();
      const typing = isTyping(e);
      const modal = ctx.ui.getState().modal !== null;
      for (const cmd of getCommands(ctx)) {
        if (!cmd.shortcut) continue;
        if (modal && !cmd.allowInModal) continue;
        if (typing && !cmd.allowInModal && !cmd.whileTyping) continue;
        if (![cmd.shortcut, ...(cmd.aliases ?? [])].some((c) => matchesCombo(c, e))) continue;
        e.preventDefault();
        if (isEnabled(cmd, ctx)) cmd.run(ctx);
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [getCtx]);
}
