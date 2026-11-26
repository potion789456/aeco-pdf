import { createColumnHelper, type ColumnDef } from "@tanstack/react-table";
import { UNITS, type TakeoffRow, type UnitSystem } from "../../viewer/model/takeoff";
import type { CustomColumn } from "../../viewer/model/types";

export type CellValue = string | number | null;

/**
 * One spec per column drives everything: the TanStack column def (sorting,
 * grouping, aggregation), the memoised leaf-row renderer, the group subtotal
 * renderer, the footer grand total, and the CSV header/values. Add a column
 * here and it shows up everywhere.
 */
export interface ColSpec {
  id: string;
  header: string;
  /** Header in CSV, with units, e.g. "Area (m²)". */
  csvHeader: string;
  width: number;
  numeric?: boolean;
  get(r: TakeoffRow): CellValue;
  format(v: CellValue): string;
  /** Sum in group subtotals and the footer. */
  sum?: boolean;
  groupable?: boolean;
  /** Inline-editable: "label" edits Markup.label, "status" the workflow status, "field" a custom column value. */
  edit?: { kind: "label" } | { kind: "status" } | { kind: "field"; columnId: string; numeric: boolean };
  custom?: CustomColumn;
}

const nf = (d: number) => new Intl.NumberFormat(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt2 = nf(2);
const fmt0 = nf(0);
const num = (v: CellValue, f: Intl.NumberFormat, suffix = "") => (typeof v === "number" ? f.format(v) + suffix : "—");

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function columnSpecs(units: UnitSystem, custom: readonly CustomColumn[]): ColSpec[] {
  const u = UNITS[units];
  const specs: ColSpec[] = [
    { id: "page", header: "Page", csvHeader: "Page", width: 56, numeric: true, groupable: true, get: (r) => r.page + 1, format: (v) => String(v) },
    { id: "subject", header: "Subject", csvHeader: "Subject", width: 170, groupable: true, get: (r) => r.subject, format: (v) => String(v ?? "") },
    { id: "label", header: "Label", csvHeader: "Label", width: 170, get: (r) => r.label, format: (v) => String(v ?? ""), edit: { kind: "label" } },
    {
      id: "status",
      header: "Status",
      csvHeader: "Status",
      width: 124,
      groupable: true,
      get: (r) => r.statusLabel,
      format: (v) => String(v ?? ""),
      edit: { kind: "status" },
    },
    { id: "statusBy", header: "Status set", csvHeader: "Status set by", width: 150, get: (r) => r.statusBy, format: (v) => String(v ?? "") },
    { id: "author", header: "Author", csvHeader: "Author", width: 110, groupable: true, get: (r) => r.author, format: (v) => String(v ?? "") },
    {
      id: "date",
      header: "Date",
      csvHeader: "Date (ISO)",
      width: 150,
      numeric: true,
      get: (r) => r.createdAt,
      format: (v) => (typeof v === "number" ? DATE.format(v) : ""),
    },
    { id: "length", header: `Length (${u.length})`, csvHeader: `Length (${u.length})`, width: 110, numeric: true, sum: true, get: (r) => r.length, format: (v) => num(v, fmt2) },
    { id: "area", header: `Area (${u.area})`, csvHeader: `Area (${u.area})`, width: 110, numeric: true, sum: true, get: (r) => r.area, format: (v) => num(v, fmt2) },
    { id: "count", header: "Count", csvHeader: "Count", width: 64, numeric: true, sum: true, get: (r) => r.count, format: (v) => num(v, fmt0) },
    {
      id: "comments",
      header: "Comments",
      csvHeader: "Latest comment",
      width: 200,
      get: (r) => (r.comments ? `${r.comments} · ${r.lastComment}` : ""),
      format: (v) => String(v ?? ""),
    },
  ];
  for (const c of custom) {
    const f = nf(c.decimals ?? (c.type === "formula" ? 2 : 0));
    const isNum = c.type !== "text";
    specs.push({
      id: `custom:${c.id}`,
      header: c.name,
      csvHeader: c.name,
      width: 130,
      numeric: isNum,
      sum: isNum,
      custom: c,
      get: (r) => r.custom[c.id] ?? null,
      format: (v) =>
        v === null || v === ""
          ? c.type === "formula" ? "—" : ""
          : typeof v === "number" ? `${c.prefix ?? ""}${f.format(v)}${c.suffix ? ` ${c.suffix}` : ""}` : String(v),
      edit: c.type === "formula" ? undefined : { kind: "field", columnId: c.id, numeric: c.type === "number" },
    });
  }
  return specs;
}

/** Sum that stays null when nothing in the group has a value (uncalibrated → "—", not "0"). */
function sumOrNull(columnId: string, leafRows: { getValue(id: string): unknown }[]) {
  let any = false;
  let s = 0;
  for (const r of leafRows) {
    const v = r.getValue(columnId);
    if (typeof v === "number") {
      any = true;
      s += v;
    }
  }
  return any ? s : null;
}

const helper = createColumnHelper<TakeoffRow>();

/** TanStack column defs from the specs. Rendering is done by our own memoised rows. */
export function tanstackColumns(specs: readonly ColSpec[]): ColumnDef<TakeoffRow, CellValue>[] {
  return specs.map((s) =>
    helper.accessor((r) => s.get(r), {
      id: s.id,
      header: s.header,
      enableGrouping: !!s.groupable,
      aggregationFn: s.sum ? sumOrNull : undefined,
      sortingFn: s.numeric ? "basic" : "alphanumeric",
    }),
  );
}
