import type { MarkupStyle, MarkupType } from "../model/types";

/** Tiny live preview of a markup style — used in the chest, palette and toolbar. */
export function PresetSwatch({ kind, style, size = 22 }: { kind: MarkupType; style: MarkupStyle; size?: number }) {
  const sw = 1.8;
  const dash = style.dash === "dashed" ? "4 2.4" : style.dash === "dotted" ? "0.1 3" : undefined;
  const common = {
    stroke: style.stroke,
    strokeWidth: sw,
    strokeDasharray: dash,
    strokeLinecap: style.dash === "dotted" ? ("round" as const) : ("butt" as const),
    strokeLinejoin: "round" as const,
    fill: style.fill ?? "none",
    fillOpacity: style.fill ? (style.fillOpacity ?? 1) : undefined,
  };
  return (
    <svg className="swatch" width={size} height={size} viewBox="0 0 24 24" aria-hidden style={{ opacity: style.opacity }}>
      {kind === "rect" && <rect x="3.5" y="5.5" width="17" height="13" rx="0.5" {...common} />}
      {kind === "cloud" && (
        <path
          d="M5 7a2.5 2.5 0 0 1 4.5-1.2 2.5 2.5 0 0 1 5 0A2.5 2.5 0 0 1 19 7a2.5 2.5 0 0 1 1.2 4.5A2.5 2.5 0 0 1 19 16a2.5 2.5 0 0 1-4.5 1.2 2.5 2.5 0 0 1-5 0A2.5 2.5 0 0 1 5 16a2.5 2.5 0 0 1-1.2-4.5A2.5 2.5 0 0 1 5 7z"
          {...common}
        />
      )}
      {kind === "polyline" && (
        <>
          <path d="M3 18 9 9l6 6 5.5-8.5" {...common} fill="none" />
          {style.arrow && <path d="m21.8 4.2-.9 5.3-3.6-2.4z" fill={style.stroke} stroke="none" />}
        </>
      )}
      {kind === "ellipse" && <ellipse cx="12" cy="12" rx="8.5" ry="6.5" {...common} />}
      {kind === "line" && (
        <>
          <path d="M4 19 18 6" {...common} fill="none" />
          {style.arrow && <path d="m20.5 3.8-1.4 5.6-4.2-4.2z" fill={style.stroke} stroke="none" />}
        </>
      )}
      {kind === "ink" && <path d="M3 17c2.5-6 5-9 6.5-7.5S8 15 10 16s4.5-6.5 6.5-6 0 5 1.5 5.5 2.5-2 2.5-2" {...common} fill="none" />}
      {kind === "highlight" && <rect x="3" y="8" width="18" height="8" rx="1" fill={style.stroke} fillOpacity={0.8} stroke="none" />}
      {kind === "text" && (
        <>
          {style.fill && <rect x="3" y="4" width="18" height="16" rx="1" fill={style.fill} stroke="none" />}
          <path d="M7 8V6.5h10V8M12 6.5v11M9.8 17.5h4.4" stroke={style.stroke} strokeWidth={1.8} fill="none" />
        </>
      )}
      {kind === "note" && <path d="M5 5h14v10h-7l-4 4v-4H5z" fill={style.fill ?? "#fde047"} stroke={style.stroke} strokeWidth={1.4} />}
      {kind === "length" && (
        <>
          <path d="M4 16 20 8" {...common} fill="none" />
          <path d="m2.9 13.8 2.2 4.4M18.9 5.8l2.2 4.4" stroke={style.stroke} strokeWidth={1.4} />
        </>
      )}
    </svg>
  );
}
