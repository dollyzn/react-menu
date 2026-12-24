import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { RowData } from "@tanstack/react-table";
import type { ColumnDef, VisibilityState } from "./features";
import type { PinnedCell } from "./data-table-column-cell";
import type { DataTableInstance } from "./types";
import { isShown, leafColumns } from "./table-columns";

type PinnedColumns = { start?: string[]; end?: string[] };
type ColumnPinning = { start: string[]; end: string[] };

/**
 * The columns that stay while the rest scrolls sideways: the ones asked, or
 * the first visible column and the last. Derived (props and visibility),
 * never stored: TanStack only reads it. Kept stable by value, so the table
 * doesn't redo its pinned headers and cells on every render.
 */
export function useColumnPinning<TData extends RowData>(
  columns: ColumnDef<TData>[],
  columnVisibility: VisibilityState,
  pinnedColumns: PinnedColumns | undefined
): ColumnPinning {
  const shownKey = leafColumns(columns)
    .filter(({ id, meta }) => id && columnVisibility[id] !== false && !meta?.isFilterOnly)
    .map(({ id }) => id)
    .join("|");
  const pinStart = pinnedColumns?.start?.join("|");
  const pinEnd = pinnedColumns?.end?.join("|");
  const pinAll = pinnedColumns !== undefined;
  return useMemo(() => {
    const shown = shownKey ? shownKey.split("|") : [];
    if (pinAll) return { start: pinStart ? pinStart.split("|") : [], end: pinEnd ? pinEnd.split("|") : [] };
    return { start: shown.slice(0, 1), end: shown.length > 1 ? shown.slice(-1) : [] };
  }, [shownKey, pinAll, pinStart, pinEnd]);
}

/**
 * Where each pinned column sticks: after the real widths of the pinned ones
 * before it (measured on the header row), and whether it draws the divider
 * (the innermost of a side, while something scrolls under it).
 */
export function usePinnedCells<TData extends RowData>(
  table: DataTableInstance<TData>,
  columnPinning: ColumnPinning,
  scroller: RefObject<HTMLDivElement | null>,
  isTable: boolean
) {
  // Scrolled sideways: the innermost pinned column of each side draws a line.
  const [edges, setEdges] = useState({ start: false, end: false });
  // Pinned columns' real widths: each one sticks after the ones before it.
  const headRow = useRef<HTMLTableRowElement>(null);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const pinnedKey = [...columnPinning.start, ...columnPinning.end].join("|");
  useEffect(() => {
    const viewport = scroller.current?.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]");
    if (!viewport) return;
    // Scrolling only moves the edges; widths can't change meanwhile.
    const updateEdges = () =>
      setEdges((prev) => {
        const next = {
          start: viewport.scrollLeft > 1,
          end: viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1,
        };
        return prev.start === next.start && prev.end === next.end ? prev : next;
      });
    const pinnedIds = new Set(pinnedKey ? pinnedKey.split("|") : []);
    const pinnedHeaders = () =>
      [...(headRow.current?.querySelectorAll<HTMLElement>("th[data-column-id]") ?? [])].filter((th) =>
        pinnedIds.has(th.dataset.columnId!)
      );
    const updateWidths = () => {
      const measured: Record<string, number> = {};
      pinnedHeaders().forEach((th) => (measured[th.dataset.columnId!] = th.getBoundingClientRect().width));
      setWidths((prev) =>
        Object.keys(measured).length === Object.keys(prev).length &&
        Object.entries(measured).every(([id, width]) => Math.abs((prev[id] ?? -1) - width) < 0.5)
          ? prev
          : measured
      );
    };
    updateEdges();
    updateWidths();
    viewport.addEventListener("scroll", updateEdges, { passive: true });
    // The pinned headers themselves too: columns can change width while the table keeps its own.
    const observer = new ResizeObserver(() => {
      updateEdges();
      updateWidths();
    });
    observer.observe(viewport);
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
    pinnedHeaders().forEach((th) => observer.observe(th));
    return () => {
      viewport.removeEventListener("scroll", updateEdges);
      observer.disconnect();
    };
  }, [isTable, pinnedKey, scroller]);

  const startPinned = table.getStartVisibleLeafColumns().filter((column) => isShown(column.columnDef.meta));
  const endPinned = table.getEndVisibleLeafColumns().filter((column) => isShown(column.columnDef.meta));
  const pins: Record<string, PinnedCell> = {};
  startPinned.reduce((offset, column, index) => {
    pins[column.id] = { side: "start", offset, line: edges.start && index === startPinned.length - 1 };
    return offset + (widths[column.id] ?? 0);
  }, 0);
  endPinned.toReversed().reduce((offset, column, index) => {
    pins[column.id] = { side: "end", offset, line: edges.end && index === endPinned.length - 1 };
    return offset + (widths[column.id] ?? 0);
  }, 0);
  return { headRow, pins };
}
