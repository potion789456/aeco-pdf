import {
  getCoreRowModel,
  getExpandedRowModel,
  getGroupedRowModel,
  getSortedRowModel,
  useReactTable,
  type ExpandedState,
  type GroupingState,
  type Row,
  type SortingState,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { cx } from "../../components/ui/cx";
import type { DocStore } from "../../viewer/model/store";
import { MARKUP_STATUSES, STATUS_META, type MarkupStatus } from "../../viewer/model/types";
import type { TakeoffRow, UnitSystem } from "../../viewer/model/takeoff";
import { CloseIcon } from "../../viewer/ui/icons";
import { useUi, useWorkspace } from "../WorkspaceContext";
import { ColumnEditor } from "./ColumnEditor";
import { columnSpecs, tanstackColumns, type ColSpec } from "./columns";
import { EditableCell } from "./EditableCell";
import { exportMarkupsCsv } from "./exportCsv";
import { useTakeoffRows } from "./useTakeoffRows";

const ROW_H = 28;
const GROUP_OPTIONS = [
  { id: "", label: "No grouping" },
  { id: "subject", label: "Group by Subject" },
  { id: "page", label: "Group by Page" },
  { id: "author", label: "Group by Author" },
  { id: "status", label: "Group by Status" },
] as const;

type StatusFilter = "all" | "open" | "hide-closed" | MarkupStatus;
const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "All statuses" },
  { id: "open", label: "Open (None / Accepted)" },
  { id: "hide-closed", label: "Hide Rejected & Void" },
  ...MARKUP_STATUSES.map((s) => ({ id: s as StatusFilter, label: `Only ${STATUS_META[s].label}` })),
];
const statusMatches = (f: StatusFilter, s: MarkupStatus) =>
  f === "all" ||
  (f === "open" ? s === "none" || s === "accepted" : f === "hide-closed" ? !STATUS_META[s].excludeOnExport : s === f);

const loadUnits = (): UnitSystem => {
  try {
    return localStorage.getItem("aeco.units") === "imperial" ? "imperial" : "metric";
  } catch {
    return "metric";
  }
};

/**
 * Bottom panel: the Markups List / quantity takeoff.
 *
 *   Yjs doc ─(throttled ~8 Hz)─▶ buildRows (per-markup cache) ─▶ TanStack
 *     (sort · group · sum aggregation · expand) ─▶ virtualised rows
 *
 * Performance contract: this panel is the ONLY React subtree that re-renders
 * on markup edits, the table updates at most ~8×/s during a drag, and a drag
 * re-renders exactly one memoised row (its TakeoffRow is the only new object).
 * Rendering is windowed, so 10k markups cost the same as 30.
 */
export function MarkupsList() {
  const open = useUi((s) => s.markupsOpen);
  const height = useUi((s) => s.markupsHeight);
  if (!open) return null;
  return <MarkupsPanel height={height} />;
}

function MarkupsPanel({ height }: { height: number }) {
  const { doc, ui, viewerRef, fileName, session } = useWorkspace();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [units, setUnits] = useState<UnitSystem>(loadUnits);
  const [grouping, setGrouping] = useState<GroupingState>([]);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [expanded, setExpanded] = useState<ExpandedState>(true);
  const [query, setQuery] = useState("");
  const [thisPage, setThisPage] = useState(false);
  const [editingColumns, setEditingColumns] = useState(false);
  const page = useUi((s) => s.pageIndex);
  const selection = useUi((s) => s.selection);

  const all = useTakeoffRows(doc, units);
  const columns = useMemo(() => doc.columnList(), [all]); // eslint-disable-line react-hooks/exhaustive-deps
  const specs = useMemo(() => columnSpecs(units, columns), [units, columns]);
  const defs = useMemo(() => tanstackColumns(specs), [specs]);

  const data = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter(
      (r) =>
        (!thisPage || r.page === page) &&
        statusMatches(statusFilter, r.status) &&
        (!q || `${r.subject} ${r.label} ${r.author} ${r.lastComment} ${r.statusLabel}`.toLowerCase().includes(q)),
    );
  }, [all, query, thisPage, page, statusFilter]);

  const table = useReactTable({
    data: data as TakeoffRow[],
    columns: defs,
    state: { sorting, grouping, expanded },
    onSortingChange: setSorting,
    onGroupingChange: setGrouping,
    onExpandedChange: setExpanded,
    getRowId: (r) => r.id,
    getCoreRowModel: getCoreRowModel(),
    getGroupedRowModel: getGroupedRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
    autoResetExpanded: false,
  });

  const rows = table.getRowModel().rows;
  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_H,
    overscan: 12,
  });

  // Canvas selection → scroll its row into view.
  const selected = useMemo(() => new Set(selection), [selection]);
  useEffect(() => {
    const id = selection[0];
    if (!id) return;
    const i = rows.findIndex((r) => !r.getIsGrouped() && r.original.id === id);
    if (i >= 0) virtual.scrollToIndex(i, { align: "auto" });
  }, [selection]); // eslint-disable-line react-hooks/exhaustive-deps

  const template = specs.map((s) => `${s.width}px`).join(" ");
  const gridStyle = { gridTemplateColumns: template } as CSSProperties;
  const totals = useMemo(() => grandTotals(specs, data), [specs, data]);

  const onRowClick = useCallback(
    (id: string, additive: boolean) => {
      const s = ui.getState();
      if (s.activeTool !== "pan") s.setTool("pan");
      if (additive) return s.toggleSelected(id);
      s.select([id]);
      viewerRef.current?.focusMarkup(id);
    },
    [ui, viewerRef],
  );
  const onStatus = useCallback(
    (id: string, status: MarkupStatus) => doc.setStatus([id], status, session.user.name),
    [doc, session],
  );

  return (
    <section className="markups glass" style={{ height }} data-testid="markups-list" aria-label="Markups list">
      <ResizeHandle />
      <header className="markups-bar">
        <strong>Markups</strong>
        <span className="muted">{data.length === all.length ? all.length : `${data.length} of ${all.length}`}</span>
        <input className="mt-search" placeholder="Filter…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter markups" />
        <label className="mt-check">
          <input type="checkbox" checked={thisPage} onChange={(e) => setThisPage(e.target.checked)} /> This page
        </label>
        <select
          value={grouping[0] ?? ""}
          onChange={(e) => {
            setGrouping(e.target.value ? [e.target.value] : []);
            setExpanded(true);
          }}
          aria-label="Group by"
          data-testid="group-by"
        >
          {GROUP_OPTIONS.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)} aria-label="Filter by status" data-testid="status-filter">
          {STATUS_FILTERS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
        <div className="segmented small" role="radiogroup" aria-label="Units">
          {(["metric", "imperial"] as const).map((u) => (
            <button
              key={u}
              aria-pressed={units === u}
              onClick={() => {
                setUnits(u);
                try {
                  localStorage.setItem("aeco.units", u);
                } catch {
                  /* ignore */
                }
              }}
            >
              {u === "metric" ? "m" : "ft"}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <button className="btn ghost small-btn" onClick={() => setEditingColumns((v) => !v)} data-testid="edit-columns">
          + Column
        </button>
        <button className="btn ghost small-btn" onClick={() => exportMarkupsCsv(table, specs, fileName)} data-testid="export-csv">
          Export CSV
        </button>
        <button className="icon-btn" onClick={() => ui.getState().toggleMarkups(false)} aria-label="Close markups list">
          <CloseIcon />
        </button>
        {editingColumns && <ColumnEditor onClose={() => setEditingColumns(false)} />}
      </header>

      <div className="mt-scroll" ref={scroller}>
        <div className="mt-inner" style={{ width: specs.reduce((a, s) => a + s.width, 0) + 24 }}>
          <div className="mt-head" style={gridStyle} role="row">
            {table.getHeaderGroups()[0]!.headers.map((h, i) => {
              const dir = h.column.getIsSorted();
              return (
                <button
                  key={h.id}
                  className={cx("mt-th", specs[i]!.numeric && "num")}
                  onClick={h.column.getToggleSortingHandler()}
                  title="Sort"
                  role="columnheader"
                >
                  {specs[i]!.header}
                  {dir && <span className="mt-sort">{dir === "asc" ? "▲" : "▼"}</span>}
                </button>
              );
            })}
          </div>

          <div className="mt-body" style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map((v) => {
              const row = rows[v.index]!;
              return row.getIsGrouped() ? (
                <GroupRow key={row.id} row={row} specs={specs} style={{ transform: `translateY(${v.start}px)`, ...gridStyle }} doc={doc} />
              ) : (
                <LeafRow
                  key={row.id}
                  data={row.original}
                  specs={specs}
                  top={v.start}
                  template={template}
                  selected={selected.has(row.original.id)}
                  indent={row.depth > 0}
                  doc={doc}
                  onClick={onRowClick}
                  onStatus={onStatus}
                />
              );
            })}
            {rows.length === 0 && <p className="mt-empty muted">No markups{all.length ? " match the filter" : " yet — draw something"}.</p>}
          </div>

          <div className="mt-foot" style={gridStyle} role="row" data-testid="grand-total">
            {specs.map((s, i) => (
              <span key={s.id} className={cx("mt-td", s.numeric && "num")}>
                {i === 0 ? "Total" : s.sum ? s.format(totals[s.id] ?? null) : ""}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

// ── rows ─────────────────────────────────────────────────────────────────────
/**
 * Memoised on primitives + the row's TakeoffRow object. That object is only
 * replaced when *its* markup changes (see buildRows' cache), so during a drag
 * every other visible row skips rendering entirely.
 */
const LeafRow = memo(function LeafRow({
  data,
  specs,
  top,
  template,
  selected,
  indent,
  doc,
  onClick,
  onStatus,
}: {
  data: TakeoffRow;
  specs: readonly ColSpec[];
  top: number;
  template: string;
  selected: boolean;
  indent: boolean;
  doc: DocStore;
  onClick(id: string, additive: boolean): void;
  onStatus(id: string, status: MarkupStatus): void;
}) {
  return (
    <div
      className={cx("mt-row", selected && "selected", indent && "indent", data.status !== "none" && `status-${data.status}`)}
      data-status={data.status}
      style={{ transform: `translateY(${top}px)`, gridTemplateColumns: template }}
      role="row"
      aria-selected={selected}
      data-testid="markup-row"
      data-id={data.id}
      onClick={(e) => onClick(data.id, e.shiftKey || e.metaKey || e.ctrlKey)}
    >
      {specs.map((s) => {
        const v = s.get(data);
        const err = s.custom && data.errors?.[s.custom.id];
        return (
          <span key={s.id} className={cx("mt-td", s.numeric && "num", err && "err")} title={err || undefined} role="cell">
            {s.edit?.kind === "status" ? (
              <select
                className="mt-status"
                value={data.status}
                style={{ ["--st" as string]: STATUS_META[data.status].color }}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => onStatus(data.id, e.target.value as MarkupStatus)}
                aria-label="Status"
                data-testid="row-status"
              >
                {MARKUP_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {STATUS_META[st].label}
                  </option>
                ))}
              </select>
            ) : s.edit ? (
              <EditableCell
                value={v}
                display={s.format(v)}
                numeric={s.edit.kind === "field" && s.edit.numeric}
                onCommit={(nv) => {
                  const edit = s.edit!;
                  if (edit.kind === "label") doc.setLabel(data.id, String(nv ?? ""));
                  else if (edit.kind === "field") doc.setField([data.id], edit.columnId, nv);
                }}
              />
            ) : (
              s.format(v)
            )}
          </span>
        );
      })}
    </div>
  );
});

function GroupRow({ row, specs, style, doc }: { row: Row<TakeoffRow>; specs: readonly ColSpec[]; style: CSSProperties; doc: DocStore }) {
  const leaves = row.getLeafRows().filter((r) => !r.getIsGrouped());
  const firstSum = Math.max(1, specs.findIndex((s) => s.sum || (s.edit?.kind === "field")));
  const groupSpec = specs.find((s) => s.id === row.groupingColumnId);
  const title = groupSpec ? groupSpec.format(row.groupingValue as never) : String(row.groupingValue);
  return (
    <div className="mt-row group" style={style} role="row" data-testid="group-row">
      <span className="mt-td mt-group-label" style={{ gridColumn: `1 / ${firstSum + 1}` }}>
        <button className="mt-chevron" onClick={row.getToggleExpandedHandler()} aria-label={row.getIsExpanded() ? "Collapse" : "Expand"}>
          {row.getIsExpanded() ? "▾" : "▸"}
        </button>
        {groupSpec?.id === "page" ? `Page ${title}` : title} <span className="muted">({leaves.length})</span>
      </span>
      {specs.slice(firstSum).map((s) => {
        // Editable custom field on a group row = "fill down": sets the value on every markup in the group.
        if (s.edit?.kind === "field") {
          const edit = s.edit;
          return (
            <span key={s.id} className={cx("mt-td", s.numeric && "num")}>
              <EditableCell
                value={null}
                display=""
                placeholder="set all…"
                numeric={edit.numeric}
                onCommit={(v) => doc.setField(leaves.map((l) => l.original.id), edit.columnId, v)}
              />
            </span>
          );
        }
        return (
          <span key={s.id} className={cx("mt-td", s.numeric && "num", s.sum && "subtotal")}>
            {s.sum ? s.format((row.getValue(s.id) as number | null) ?? null) : ""}
          </span>
        );
      })}
    </div>
  );
}

function grandTotals(specs: readonly ColSpec[], rows: readonly TakeoffRow[]) {
  const out: Record<string, number | null> = {};
  for (const s of specs) {
    if (!s.sum) continue;
    let any = false;
    let sum = 0;
    for (const r of rows) {
      const v = s.get(r);
      if (typeof v === "number") {
        any = true;
        sum += v;
      }
    }
    out[s.id] = any ? sum : null;
  }
  return out;
}

/** Drag the top edge to resize (height lives in the UI store; the canvas re-fits via ResizeObserver). */
function ResizeHandle() {
  const { ui } = useWorkspace();
  const onDown = (e: ReactPointerEvent) => {
    const startY = e.clientY;
    const start = ui.getState().markupsHeight;
    const move = (ev: PointerEvent) => ui.getState().setMarkupsHeight(start + (startY - ev.clientY));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return <div className="markups-resize" onPointerDown={onDown} role="separator" aria-orientation="horizontal" aria-label="Resize markups list" />;
}

