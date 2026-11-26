/**
 * Tiny keyboard-shortcut matcher/formatter (no dependency).
 *
 * Combo syntax: modifiers joined with "+", key last, case-insensitive:
 *   "r", "mod+k", "mod+shift+z", "shift+1", "pagedown", "escape", "=", "plus"
 * `mod` = ⌘ on macOS, Ctrl elsewhere.
 */
export const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

const ALIASES: Record<string, string> = { plus: "+", space: " ", esc: "escape" };

export function matchesCombo(combo: string, e: KeyboardEvent): boolean {
  const parts = combo.toLowerCase().split("+");
  const last = parts.pop()!;
  const k = ALIASES[last] ?? last;
  const mods = new Set(parts);

  const primary = IS_MAC ? e.metaKey : e.ctrlKey;
  const secondary = IS_MAC ? e.ctrlKey : e.metaKey;
  if (mods.has("mod") !== primary || secondary) return false; // bare "r" must not fire on Cmd+R
  if (mods.has("alt") !== e.altKey) return false;

  const isSymbol = k.length === 1 && !/[a-z0-9]/.test(k);
  // Symbols like "+" or "?" already imply Shift on most layouts — don't require it.
  if (!isSymbol && mods.has("shift") !== e.shiftKey) return false;

  const eventKey = e.key.toLowerCase();
  const code = e.code.toLowerCase();
  if (eventKey === k) return true;
  // Layout-independent fallbacks: "shift+1" (e.key === "!"), non-Latin layouts.
  if (/^[a-z]$/.test(k)) return code === `key${k}`;
  if (/^[0-9]$/.test(k)) return code === `digit${k}`;
  return false;
}

const MAC_GLYPHS: Record<string, string> = { mod: "⌘", shift: "⇧", alt: "⌥" };
const PC_NAMES: Record<string, string> = { mod: "Ctrl", shift: "Shift", alt: "Alt" };
const KEY_NAMES: Record<string, string> = {
  escape: "Esc",
  pagedown: "PgDn",
  pageup: "PgUp",
  plus: "+",
  space: "Space",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
};

/** "mod+shift+z" → ["⌘", "⇧", "Z"] (macOS) or ["Ctrl", "Shift", "Z"]. */
export function formatCombo(combo: string): string[] {
  return combo
    .toLowerCase()
    .split("+")
    .map((p, i, all) =>
      i < all.length - 1 ? ((IS_MAC ? MAC_GLYPHS : PC_NAMES)[p] ?? p) : (KEY_NAMES[p] ?? p.toUpperCase()),
    );
}
