import { useState, type FormEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { calibrationFromDistance, calibrationFromRatio } from "../model/measure";
import type { Calibration, LengthUnit } from "../model/types";

interface Props {
  open: boolean;
  /** Distance between the two picked points, in PDF points. */
  pdfDistance: number;
  current?: Calibration;
  onApply(c: Calibration): void;
  onCancel(): void;
}

const UNITS: LengthUnit[] = ["mm", "cm", "m", "in", "ft"];

/** Presentational: knows nothing about stores. Wired up in shell/CalibrationFlow. */
export function CalibrateDialog({ open, onCancel, ...rest }: Props) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="dialog">
        {/* Remount per request so the form starts fresh each time. */}
        {open && <CalibrateForm key={rest.pdfDistance} onCancel={onCancel} {...rest} />}
      </DialogContent>
    </Dialog>
  );
}

function CalibrateForm({ pdfDistance, current, onApply, onCancel }: Omit<Props, "open">) {
  const [mode, setMode] = useState<"distance" | "ratio">("distance");
  const [value, setValue] = useState("");
  const [ratio, setRatio] = useState("100");
  const [unit, setUnit] = useState<LengthUnit>(current?.unit ?? "mm");

  const real = parseFloat(value);
  const n = parseFloat(ratio);
  const valid = mode === "distance" ? real > 0 : n > 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    onApply(mode === "distance" ? calibrationFromDistance(pdfDistance, real, unit) : calibrationFromRatio(n, unit));
  };

  return (
    <form onSubmit={submit} className="dialog-form">
      <DialogTitle>Calibrate scale</DialogTitle>
      <DialogDescription>
        Applies to this page for everyone on the document. Existing measurements update instantly.
        {current && <> Current: {current.label}.</>}
      </DialogDescription>

      <div className="segmented">
        <button type="button" aria-pressed={mode === "distance"} onClick={() => setMode("distance")}>
          Known distance
        </button>
        <button type="button" aria-pressed={mode === "ratio"} onClick={() => setMode("ratio")}>
          Drawing scale
        </button>
      </div>

      {mode === "distance" ? (
        <label className="field">
          <span>The line you drew measures</span>
          <div className="row">
            <input
              autoFocus
              inputMode="decimal"
              placeholder="e.g. 7200"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <UnitSelect unit={unit} onChange={setUnit} />
          </div>
        </label>
      ) : (
        <label className="field">
          <span>Sheet plotted at true size, scale</span>
          <div className="row">
            <span className="prefix">1&nbsp;:</span>
            <input autoFocus inputMode="decimal" value={ratio} onChange={(e) => setRatio(e.target.value)} />
            <UnitSelect unit={unit} onChange={setUnit} />
          </div>
        </label>
      )}

      <div className="actions">
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={!valid}>
          Apply
        </button>
      </div>
    </form>
  );
}

function UnitSelect({ unit, onChange }: { unit: LengthUnit; onChange(u: LengthUnit): void }) {
  return (
    <select value={unit} onChange={(e) => onChange(e.target.value as LengthUnit)} aria-label="Unit">
      {UNITS.map((u) => (
        <option key={u}>{u}</option>
      ))}
    </select>
  );
}
