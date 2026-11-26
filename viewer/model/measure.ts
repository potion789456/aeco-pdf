import { distance as dist2, polygonArea as polyArea, polylineLength as polyLen } from "../geometry";
import type { Calibration, LengthUnit, Markup } from "./types";

/** 1 PDF point = 1/72 inch. */
export const MM_PER_POINT = 25.4 / 72;

export const MM_PER_UNIT: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };

/** Calibration from two picked points and the known real distance between them. */
export function calibrationFromDistance(pdfDistance: number, real: number, unit: LengthUnit): Calibration {
  return { unit, realPerPoint: real / pdfDistance, label: `Calibrated (${formatLength(real, unit)})` };
}

/**
 * Calibration from a drawing scale "1:N" — valid when the PDF was plotted at
 * true paper size (true for most CAD/Revit exports).
 */
export function calibrationFromRatio(ratio: number, unit: LengthUnit): Calibration {
  return { unit, realPerPoint: (MM_PER_POINT * ratio) / MM_PER_UNIT[unit], label: `1:${ratio}` };
}

export function formatLength(v: number, unit: LengthUnit): string {
  if (unit === "ft") {
    // Architectural feet-inches: 12'-6 1/2"
    const totalSixteenths = Math.round(v * 12 * 16);
    const feet = Math.floor(totalSixteenths / 192);
    let rem = totalSixteenths - feet * 192;
    const inches = Math.floor(rem / 16);
    rem -= inches * 16;
    const frac = rem === 0 ? "" : ` ${simplify(rem, 16)}`;
    return `${feet}'-${inches}${frac}"`;
  }
  const decimals = unit === "mm" ? 0 : unit === "cm" ? 1 : unit === "m" ? 3 : 2;
  return `${v.toLocaleString(undefined, { maximumFractionDigits: decimals, minimumFractionDigits: decimals })} ${unit}`;
}

export function formatArea(v: number, unit: LengthUnit): string {
  if (unit === "mm") return formatArea(v / 1e6, "m"); // nobody quotes room areas in mm²
  if (unit === "in") return formatArea(v / 144, "ft");
  const decimals = unit === "cm" ? 0 : 2;
  return `${v.toLocaleString(undefined, { maximumFractionDigits: decimals, minimumFractionDigits: decimals })} ${unit}²`;
}

function simplify(n: number, d: number): string {
  const g = gcd(n, d);
  return `${n / g}/${d / g}`;
}
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export const measureLength = (pts: number, c: Calibration) => formatLength(pts * c.realPerPoint, c.unit);
export const measureArea = (pts2: number, c: Calibration) => formatArea(pts2 * c.realPerPoint ** 2, c.unit);


/** Human-readable quantities for the inspector (empty when the page isn't calibrated). */
export function markupMeasurements(m: Markup, c: Calibration | undefined): { label: string; value: string }[] {
  if (!c) return [];
  switch (m.type) {
    case "rect":
    case "cloud":
      return [
        { label: "Width", value: measureLength(m.w, c) },
        { label: "Height", value: measureLength(m.h, c) },
        { label: "Area", value: measureArea(m.w * m.h, c) },
      ];
    case "ellipse":
      return [
        { label: "Width", value: measureLength(m.w, c) },
        { label: "Height", value: measureLength(m.h, c) },
        { label: "Area", value: measureArea((Math.PI * m.w * m.h) / 4, c) },
      ];
    case "length":
    case "line":
      return [{ label: "Length", value: measureLength(dist2(m.a, m.b), c) }];
    case "ink":
      return [{ label: "Length", value: measureLength(m.paths.reduce((s, p) => s + polyLen(p), 0), c) }];
    case "text":
    case "note":
    case "highlight":
    case "hyperlink":
      return [];
    case "polyline":
      return m.closed
        ? [
            { label: "Perimeter", value: measureLength(polyLen(m.points, true), c) },
            { label: "Area", value: measureArea(polyArea(m.points), c) },
          ]
        : [
            { label: "Length", value: measureLength(polyLen(m.points), c) },
            { label: "Vertices", value: String(m.points.length) },
          ];
  }
}
