import type { Row, Table } from "@tanstack/react-table";
import type { TakeoffRow } from "../../viewer/model/takeoff";
import type { ColSpec } from "./columns";
import { downloadText, toCsv, type CsvCell } from "./csv";

/**
 * Export exactly what the Markups List shows: current filter, sort order and
 * grouping. When grouped, each group's rows are followed by a subtotal row;
 * a grand total closes the file. Raw numbers (not formatted strings) so the
 * CSV sums correctly in Excel.
 */
export function markupsToCsv(table: Table<TakeoffRow>, specs: readonly ColSpec[]): string {
  const header = ["Row type", ...specs.map((s) => s.csvHeader)];
  const out: CsvCell[][] = [];
  const cell = (s: ColSpec, r: TakeoffRow): CsvCell => (s.id === "date" ? new Date(r.createdAt).toISOString() : s.get(r));

  const walk = (rows: Row<TakeoffRow>[]) => {
    for (const row of rows) {
      if (row.getIsGrouped()) {
        walk(row.subRows);
        out.push([
          "Subtotal",
          ...specs.map((s) =>
            s.id === row.groupingColumnId
              ? `${String(row.groupingValue)} (${row.getLeafRows().filter((r) => !r.getIsGrouped()).length})`
              : s.sum
                ? (row.getValue(s.id) as CsvCell)
                : "",
          ),
        ]);
      } else {
        out.push(["Markup", ...specs.map((s) => cell(s, row.original))]);
      }
    }
  };
  const top = table.getSortedRowModel().rows;
  walk(top);

  const leaves = collectLeaves(top);
  out.push([
    "Total",
    ...specs.map((s, i) => {
      if (i === 0) return `${leaves.length} markups`;
      if (!s.sum) return "";
      let any = false;
      const sum = leaves.reduce((acc, r) => {
        const v = s.get(r);
        if (typeof v === "number") any = true;
        return acc + (typeof v === "number" ? v : 0);
      }, 0);
      return any ? sum : null;
    }),
  ]);
  return toCsv(header, out);
}

export function collectLeaves(rows: Row<TakeoffRow>[], acc: TakeoffRow[] = []): TakeoffRow[] {
  for (const r of rows) {
    if (r.getIsGrouped()) collectLeaves(r.subRows, acc);
    else acc.push(r.original);
  }
  return acc;
}

export function exportMarkupsCsv(table: Table<TakeoffRow>, specs: readonly ColSpec[], baseName: string) {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  downloadText(`${baseName.replace(/\.pdf$/i, "")}-markups-${stamp}.csv`, markupsToCsv(table, specs));
}
