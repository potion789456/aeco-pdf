import { formatCombo } from "../../commands/shortcuts";
import { cx } from "./cx";

/** Renders a shortcut combo as key caps: "mod+shift+z" → ⌘ ⇧ Z */
export function Kbd({ combo, subtle, className }: { combo: string; subtle?: boolean; className?: string }) {
  return (
    <span className={cx("kbd-group", subtle && "kbd-subtle", className)} aria-label={combo}>
      {formatCombo(combo).map((k, i) => (
        <kbd key={i} className="kbd">
          {k}
        </kbd>
      ))}
    </span>
  );
}
