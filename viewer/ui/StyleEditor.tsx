import { PEN_WEIGHTS_MM } from "../model/presets";
import { PT_PER_MM, type LineDash, type MarkupStyle, type MarkupType } from "../model/types";

interface Props {
  kind: MarkupType;
  style: MarkupStyle;
  /** Receives only the changed fields; callers merge (DocStore does it inside a Yjs transaction). */
  onChange(patch: Partial<MarkupStyle>): void;
}

const DASHES: LineDash[] = ["solid", "dashed", "dotted"];
const FONT_SIZES = [8, 10, 12, 14, 18, 24, 36, 48];
const FILLABLE: MarkupType[] = ["rect", "cloud", "ellipse", "polyline", "text", "note"];

/** Colour / weight (mm) / line type / fill / arrows / text size — per kind, shared by selections and presets. */
export function StyleEditor({ kind, style, onChange }: Props) {
  const mm = style.width / PT_PER_MM;
  const nearest = PEN_WEIGHTS_MM.reduce((a, b) => (Math.abs(b - mm) < Math.abs(a - mm) ? b : a));
  const isText = kind === "text";
  const isMarkup = kind === "highlight";
  const hasLine = !isMarkup && kind !== "note";

  return (
    <div className="style-editor">
      <label className="se-row">
        <span>{isText ? "Text" : "Colour"}</span>
        <input type="color" value={style.stroke} onChange={(e) => onChange({ stroke: e.target.value })} aria-label="Colour" data-testid="style-colour" />
        {isText && (
          <select value={style.fontSize ?? 12} onChange={(e) => onChange({ fontSize: Number(e.target.value) })} aria-label="Text size" data-testid="font-size">
            {FONT_SIZES.map((s) => (
              <option key={s} value={s}>
                {s} pt
              </option>
            ))}
          </select>
        )}
        {hasLine && !isText && (
          <select
            value={nearest}
            onChange={(e) => onChange({ width: +(Number(e.target.value) * PT_PER_MM).toFixed(3) })}
            aria-label="Line weight"
          >
            {PEN_WEIGHTS_MM.map((w) => (
              <option key={w} value={w}>
                {w} mm
              </option>
            ))}
          </select>
        )}
      </label>

      {isText && (
        <label className="se-row se-check">
          <input type="checkbox" checked={style.width > 0} onChange={(e) => onChange({ width: e.target.checked ? 0.75 : 0 })} />
          <span>Border</span>
        </label>
      )}

      {hasLine && !isText && kind !== "ink" && (
        <div className="se-row">
          <span>Line</span>
          <div className="segmented small">
            {DASHES.map((d) => (
              <button key={d} type="button" aria-pressed={(style.dash ?? "solid") === d} onClick={() => onChange({ dash: d })} title={d}>
                <svg width="26" height="8" aria-hidden>
                  <line
                    x1="1"
                    y1="4"
                    x2="25"
                    y2="4"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap={d === "dotted" ? "round" : "butt"}
                    strokeDasharray={d === "dashed" ? "6 3" : d === "dotted" ? "0.1 4" : undefined}
                  />
                </svg>
              </button>
            ))}
          </div>
        </div>
      )}

      {FILLABLE.includes(kind) && (
        <div className="se-row">
          <label className="se-check">
            <input
              type="checkbox"
              checked={!!style.fill}
              onChange={(e) =>
                onChange(e.target.checked ? { fill: isText ? "#ffffff" : style.stroke, fillOpacity: style.fillOpacity ?? (isText ? 1 : 0.2) } : { fill: null })
              }
            />
            <span>{isText ? "Background" : "Fill"}</span>
          </label>
          {style.fill && (
            <>
              <input type="color" value={style.fill} onChange={(e) => onChange({ fill: e.target.value })} aria-label="Fill colour" />
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={Math.round((style.fillOpacity ?? 1) * 100)}
                onChange={(e) => onChange({ fillOpacity: Number(e.target.value) / 100 })}
                aria-label="Fill opacity"
              />
              <span className="se-value">{Math.round((style.fillOpacity ?? 1) * 100)}%</span>
            </>
          )}
        </div>
      )}

      {(isMarkup || kind === "ink") && (
        <div className="se-row">
          <span>Opacity</span>
          <input type="range" min={10} max={100} step={5} value={Math.round(style.opacity * 100)} onChange={(e) => onChange({ opacity: Number(e.target.value) / 100 })} aria-label="Opacity" />
          <span className="se-value">{Math.round(style.opacity * 100)}%</span>
        </div>
      )}

      {kind === "polyline" && (
        <label className="se-row se-check">
          <input type="checkbox" checked={!!style.arrow} onChange={(e) => onChange({ arrow: e.target.checked })} />
          <span>Arrowhead at end</span>
        </label>
      )}
      {kind === "line" && (
        <div className="se-row">
          <label className="se-check">
            <input type="checkbox" checked={!!style.arrowStart} onChange={(e) => onChange({ arrowStart: e.target.checked })} />
            <span>Start arrow</span>
          </label>
          <label className="se-check">
            <input type="checkbox" checked={!!style.arrow} onChange={(e) => onChange({ arrow: e.target.checked })} />
            <span>End arrow</span>
          </label>
        </div>
      )}
    </div>
  );
}
