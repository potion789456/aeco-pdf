import { cx } from "../components/ui/cx";
import { useUi } from "./WorkspaceContext";

/** Transient, non-blocking message (soft-lock warnings, etc.). */
export function Notice() {
  const notice = useUi((s) => s.notice);
  if (!notice) return null;
  return (
    <div key={notice.id} className={cx("notice glass", notice.tone)} role="status" data-testid="notice">
      {notice.text}
    </div>
  );
}
