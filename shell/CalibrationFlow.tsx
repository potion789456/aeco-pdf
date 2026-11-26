import { distance } from "../viewer/geometry";
import { CalibrateDialog } from "../viewer/ui/CalibrateDialog";
import { useUi, useWorkspace } from "./WorkspaceContext";

/** Connects the calibrate tool's request (ui store) to the dialog and the shared doc (Yjs). */
export function CalibrationFlow() {
  const { ui, doc } = useWorkspace();
  const modal = useUi((s) => s.modal);
  const req = modal?.kind === "calibrate" ? modal : null;

  return (
    <CalibrateDialog
      open={!!req}
      pdfDistance={req ? distance(req.a, req.b) : 1}
      current={req ? doc.calibration(req.page) : undefined}
      onCancel={() => ui.getState().closeModal()}
      onApply={(c) => {
        if (!req) return;
        doc.setCalibration(req.page, c);
        ui.getState().closeModal();
        ui.getState().setTool("length"); // natural next step after calibrating
      }}
    />
  );
}
