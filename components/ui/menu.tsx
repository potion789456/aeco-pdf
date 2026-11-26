import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "./cx";

/** A small popover menu: a trigger button + a list that closes on outside click / Esc / selection. */
export function Menu({
  label,
  button,
  className,
  align = "left",
  placement = "below",
  children,
  testId,
}: {
  label: string;
  button: ReactNode;
  className?: string;
  align?: "left" | "right" | "center";
  placement?: "below" | "above";
  children: (close: () => void) => ReactNode;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden" });
  // The list is portalled to <body> with fixed coordinates, so scrolling / blurred
  // containers (the tool strip on phones) can't clip it. Kept inside the viewport.
  useLayoutEffect(() => {
    if (!open) return setPos({ visibility: "hidden" });
    const btn = ref.current?.getBoundingClientRect();
    const el = menu.current;
    if (!btn || !el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = align === "right" ? btn.right - w : align === "center" ? btn.left + btn.width / 2 - w / 2 : btn.left;
    left = Math.max(8, Math.min(vw - w - 8, left));
    const below = placement === "below" ? btn.bottom + 6 + h <= vh - 8 || btn.top - 8 - h < 8 : btn.top - 8 - h < 8;
    const top = below ? btn.bottom + 6 : btn.top - 8 - h;
    setPos({ left, top: Math.max(8, top), maxHeight: vh - 16 });
  }, [open, align, placement]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !menu.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);
  return (
    <div className="menu-wrap" ref={ref}>
      <button className={cx("icon-btn", className)} aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid={testId}>
        {button}
      </button>
      {open &&
        createPortal(
          <div ref={menu} className="menu glass" role="menu" style={pos}>
            {children(() => setOpen(false))}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function MenuItem({
  onSelect,
  children,
  shortcut,
  disabled,
  danger,
  testId,
}: {
  onSelect(): void;
  children: ReactNode;
  shortcut?: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  testId?: string;
}) {
  return (
    <button className={cx("menu-item", danger && "danger")} role="menuitem" disabled={disabled} onClick={onSelect} data-testid={testId}>
      <span>{children}</span>
      {shortcut && <span className="menu-shortcut">{shortcut}</span>}
    </button>
  );
}

export const MenuSeparator = () => <div className="menu-sep" role="separator" />;
