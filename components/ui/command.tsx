import { Command as Cmdk } from "cmdk";
import type { ComponentProps, ReactNode } from "react";
import { SearchIcon } from "../../viewer/ui/icons";
import { cx } from "./cx";

/**
 * shadcn-style wrappers over cmdk. cmdk handles fuzzy filtering/ranking,
 * ↑/↓/Enter navigation and ARIA combobox semantics; styling hooks off its
 * [cmdk-*] attributes in styles.css.
 */
export function Command({ className, ...props }: ComponentProps<typeof Cmdk>) {
  return <Cmdk className={cx("cmd", className)} {...props} />;
}

export function CommandInput({ className, ...props }: ComponentProps<typeof Cmdk.Input>) {
  return (
    <div className="cmd-input-wrap">
      <SearchIcon />
      <Cmdk.Input className={cx("cmd-input", className)} {...props} />
      <kbd className="kbd">esc</kbd>
    </div>
  );
}

export const CommandList = ({ className, ...props }: ComponentProps<typeof Cmdk.List>) => (
  <Cmdk.List className={cx("cmd-list", className)} {...props} />
);

export const CommandEmpty = (props: ComponentProps<typeof Cmdk.Empty>) => <Cmdk.Empty className="cmd-empty" {...props} />;

export const CommandGroup = ({ className, ...props }: ComponentProps<typeof Cmdk.Group>) => (
  <Cmdk.Group className={cx("cmd-group", className)} {...props} />
);

export const CommandItem = ({ className, ...props }: ComponentProps<typeof Cmdk.Item>) => (
  <Cmdk.Item className={cx("cmd-item", className)} {...props} />
);

export const CommandShortcut = ({ children }: { children: ReactNode }) => <span className="cmd-shortcut">{children}</span>;
