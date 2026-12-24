import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flexRender, useTable, type RowData } from "@tanstack/react-table";
import {
  dataTableFeatures,
  type ColumnDef,
  type ColumnFiltersState,
  type PaginationState,
  type Row,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
} from "./features";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { DataTablePagination } from "./data-table-pagination";
import { PinnedCellContext, pinnedStyle } from "./data-table-column-cell";
import { DataTableToolbar } from "./data-table-toolbar";
import { DataTableMobileToolbar } from "./data-table-mobile-toolbar";
import { DataTableLoadMore } from "./data-table-load-more";
import { EmptyState } from "./data-table-empty-state";
import { ROW_DENSITY, SKELETON_ROW_HEIGHT } from "./density";
import { isShown, withCounts } from "./table-columns";
import { useColumnPinning, usePinnedCells } from "./use-pinned-columns";
import type { ColumnsConfig, DefaultVisibility, DensityOption, ViewMode } from "./types";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { useHydrated } from "@/hooks/use-hydrated";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocalStorage } from "usehooks-ts";
import { env } from "@/lib/env";
import type { FacetCounts } from "@react-menu/contracts";

export type {
  ColumnsConfig,
  DataTableInstance,
  DensityOption,
  FilterGroup,
  FilterOption,
  ViewMode,
} from "./types";

/** The line under the header, which a pinned header's own shadow must keep. */
const HEADER_LINE = "inset 0 -1px 0 var(--color-border)";

interface DataTableProps<TData extends RowData> {
  tableId: string;
  data: TData[];
  /** `ColumnDef<TData>`: v9 generics are invariant, so mixed value types are `unknown`. */
  columns: ColumnDef<TData>[];
  columnsConfig?: ColumnsConfig[];
  loading?: boolean;
  getRowId?: (row: TData) => string;
  wrapperClassName?: string;
  className?: string;
  tableHeaderClassName?: string;
  rowCount?: number;
  onRowClick?: (row: Row<TData>) => void;
  defaultDensity?: DensityOption;
  renderCard?: (row: Row<TData>) => React.ReactNode;
  defaultViewMode?: ViewMode;
  defaultCardsOnMobile?: boolean;
  cardsContainerClassName?: string;
  defaultVisibility?: DefaultVisibility;
  externalSorting?: SortingState;
  externalColumnFilters?: ColumnFiltersState;
  externalPagination?: PaginationState;
  externalRowSelection?: RowSelectionState;
  onExternalSortingChange?: React.Dispatch<React.SetStateAction<SortingState>>;
  onExternalColumnFiltersChange?: React.Dispatch<
    React.SetStateAction<ColumnFiltersState>
  >;
  onExternalPaginationChange?: React.Dispatch<
    React.SetStateAction<PaginationState>
  >;
  onExternalRowSelectionChange?: React.Dispatch<
    React.SetStateAction<RowSelectionState>
  >;
  /** The most rows the API returns at once: phones stop "Carregar mais" there. */
  maxPageSize?: number;
  /**
   * Columns that stay while the rest scrolls sideways, by id: `start` on the
   * left, `end` on the right (any number; their real widths set the offsets).
   * Default: the first visible column and the last. `{}` pins none.
   */
  pinnedColumns?: { start?: string[]; end?: string[] };
  /**
   * A request is in flight (server-side tables: `useTableQuery`'s `loading`).
   * Phones tell a slow "Carregar mais" from a failed one by it.
   */
  fetching?: boolean;
  /**
   * Counts per filter option from the API (`useTableQuery`'s `facets`): shown
   * next to each option, keyed by the config's `key` and the option's value.
   */
  facets?: FacetCounts;
  /** `useTableQuery`'s `facetsStale`: the counts shown are being recounted. */
  facetsStale?: boolean;
}

export function DataTable<TData extends RowData>({
  tableId,
  data,
  columns,
  columnsConfig,
  loading,
  getRowId,
  wrapperClassName,
  className,
  tableHeaderClassName,
  rowCount,
  onRowClick,
  defaultDensity,
  renderCard,
  defaultViewMode,
  defaultCardsOnMobile,
  cardsContainerClassName,
  defaultVisibility,
  externalSorting,
  externalColumnFilters,
  externalPagination,
  externalRowSelection,
  onExternalSortingChange,
  onExternalColumnFiltersChange,
  onExternalPaginationChange,
  onExternalRowSelectionChange,
  maxPageSize,
  fetching,
  pinnedColumns,
  facets,
  facetsStale = false,
}: DataTableProps<TData>) {
  const storageBaseName = env.NEXT_PUBLIC_STORAGE_BASE_NAME;

  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [columnVisibility, setColumnVisibility] =
    useLocalStorage<VisibilityState>(
      `${storageBaseName}:${tableId}:columnVisibility`,
      {}
    );
  const [density, setDensity] = useLocalStorage<DensityOption>(
    `${storageBaseName}:${tableId}:rowDensity`,
    defaultDensity || "default"
  );
  const [viewMode, setViewMode] = useLocalStorage<ViewMode>(
    `${storageBaseName}:${tableId}:viewMode`,
    defaultViewMode || "table"
  );
  /** The person picked a view with the toggle: phones stop defaulting to cards. */
  const [viewModeChosen, setViewModeChosen] = useLocalStorage<boolean>(
    `${storageBaseName}:${tableId}:viewModeChosen`,
    false
  );
  const chooseViewMode = useCallback(
    (mode: ViewMode) => {
      setViewModeChosen(true);
      setViewMode(mode);
    },
    [setViewMode, setViewModeChosen]
  );

  const [sorting, setSorting] = useState<SortingState>(externalSorting || []);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>(
    externalColumnFilters || []
  );
  const [pagination, setPagination] = useState<PaginationState>(
    externalPagination || {
      pageIndex: 0,
      pageSize: 10,
    }
  );

  useEffect(() => {
    if (defaultVisibility) {
      const sortedBreakpoints = Object.keys(defaultVisibility)
        .map(Number)
        .sort((a, b) => b - a);

      const handleResponsiveVisibility = () => {
        if (typeof window === "undefined") return;

        const windowWidth = window.innerWidth;
        let matchedVisibility: VisibilityState = {};

        for (const breakpoint of sortedBreakpoints) {
          if (windowWidth <= breakpoint) {
            matchedVisibility = defaultVisibility[breakpoint];
            break;
          }
        }

        setColumnVisibility((prev) => ({
          ...prev,
          ...matchedVisibility,
        }));
      };

      handleResponsiveVisibility();
    }
  }, [defaultVisibility, setColumnVisibility]);

  // Phones start on cards, until the toggle is used: forcing them on every
  // change undid "Exibir como tabela" at once.
  useEffect(() => {
    if (!renderCard || !defaultCardsOnMobile || viewModeChosen || typeof window === "undefined")
      return;
    if (window.innerWidth < 768 && viewMode !== "cards") {
      setViewMode("cards");
    }
  }, [defaultCardsOnMobile, renderCard, setViewMode, viewMode, viewModeChosen]);

  const columnPinning = useColumnPinning(columns, columnVisibility, pinnedColumns);

  const table = useTable({
    features: dataTableFeatures,
    data,
    columns,
    state: {
      columnPinning,
      sorting: externalSorting || sorting,
      columnVisibility,
      columnFilters: externalColumnFilters || columnFilters,
      pagination: externalPagination || pagination,
      rowSelection: externalRowSelection || rowSelection,
    },
    enableRowSelection: true,
    onRowSelectionChange: onExternalRowSelectionChange || setRowSelection,
    onSortingChange: onExternalSortingChange || setSorting,
    onColumnFiltersChange: onExternalColumnFiltersChange || setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onPaginationChange: onExternalPaginationChange || setPagination,
    getRowId,
    manualPagination: !!onExternalPaginationChange,
    manualSorting: !!onExternalSortingChange,
    manualFiltering: !!onExternalColumnFiltersChange,
    rowCount: !!onExternalPaginationChange ? rowCount : undefined,
    meta: {
      tableId,
      // Cells size their buttons by it (see ./density.ts).
      density,
    },
  });

  // Phones get their own toolbar and "Carregar mais" instead of pages
  // (after hydration: the server renders the desktop one).
  const isMobile = useIsMobile();
  const compact = useHydrated() && isMobile;

  // The API's counts on the filters' options ("Entregue 112").
  const countedConfig = useMemo(
    () => withCounts(columnsConfig, facets, facetsStale),
    [columnsConfig, facets, facetsStale]
  );
  const { pageIndex, pageSize } = table.state.pagination;

  // A link to page 3 opened on a phone: the list from the top through it.
  useEffect(() => {
    if (!compact || pageIndex === 0) return;
    table.setPagination({
      pageIndex: 0,
      pageSize: Math.min((pageIndex + 1) * pageSize, maxPageSize ?? Number.POSITIVE_INFINITY),
    });
  }, [compact, pageIndex, pageSize, maxPageSize, table]);

  // A phone's grown size (a shared link) on a desktop: the nearest size the
  // pages offer, so "Linhas por página" shows one of its own.
  const hydrated = useHydrated();
  useEffect(() => {
    if (!hydrated || isMobile || !onExternalPaginationChange) return;
    const sizes: number[] = env.NEXT_PUBLIC_PAGE_SIZES;
    if (sizes.length === 0 || sizes.includes(pageSize)) return;
    const nearest = sizes.reduce((best, size) => (Math.abs(size - pageSize) < Math.abs(best - pageSize) ? size : best));
    table.setPagination({ pageIndex: 0, pageSize: nearest });
  }, [hydrated, isMobile, pageSize, onExternalPaginationChange, table]);

  const isTable = viewMode === "table" || !renderCard;
  const rows = table.getRowModel().rows;
  // Nothing on screen yet: placeholders shaped like the rows, not a spinner.
  const firstLoad = loading && rows.length === 0 && table.getCoreRowModel().rows.length === 0;
  const refreshing = loading && rows.length > 0;
  const filtered = table.state.columnFilters.length > 0;
  const clearFilters = () => table.setColumnFilters([]);
  const visibleColumns = table.getVisibleLeafColumns().filter((column) => isShown(column.columnDef.meta));

  // A new page starts at the top of the list (not where the last one ended).
  const top = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const toTop = () => {
    const viewport = scroller.current?.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]");
    if (viewport) viewport.scrollTop = 0;
    const box = top.current?.getBoundingClientRect();
    // Below the panel's header (48px).
    if (box && box.top < 64) {
      window.scrollTo({
        top: window.scrollY + box.top - 64,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
    }
  };

  const { headRow, pins } = usePinnedCells(table, columnPinning, scroller, isTable);

  // Pinned on the sides, the rest in between, in that order.
  const orderedHeaders = [
    ...table.getStartLeafHeaders(),
    ...table.getCenterLeafHeaders(),
    ...table.getEndLeafHeaders(),
  ].filter((header) => isShown(header.column.columnDef.meta));
  const orderedCells = (row: Row<TData>) =>
    [...row.getStartVisibleCells(), ...row.getCenterVisibleCells(), ...row.getEndVisibleCells()].filter((cell) =>
      isShown(cell.column.columnDef.meta)
    );

  // A click inside the row (or card) itself. React bubbles events from portals through the
  // component tree, so a dialog or menu a cell opens would otherwise open the row too
  // (its "Cancelar" opened the partner behind it).
  const rowClick = (row: Row<TData>) => (event: React.MouseEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    onRowClick?.(row);
  };

  // Rows that open something: Tab reaches them, Enter opens, arrows move.
  const rowKeys = (row: Row<TData>) => (event: React.KeyboardEvent<HTMLTableRowElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onRowClick?.(row);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next =
        event.key === "ArrowDown"
          ? event.currentTarget.nextElementSibling
          : event.currentTarget.previousElementSibling;
      (next as HTMLElement | null)?.focus();
    }
  };

  // A little more room at the table's two edges.
  const edgePadding = "[&>*:first-child]:pl-4 [&>*:last-child]:pr-4";

  // A page past the end (its last row deleted, an old link): back to the last one.
  const total = table.getRowCount();
  const busy = Boolean(loading || fetching);
  const { pageIndex: currentPage } = table.state.pagination;
  useEffect(() => {
    if (busy || compact || rows.length > 0 || total === 0 || currentPage === 0) return;
    table.setPageIndex(Math.max(table.getPageCount() - 1, 0));
  }, [busy, compact, rows.length, total, currentPage, table]);

  const emptyState = (
    <EmptyState filtered={filtered} onClear={clearFilters} />
  );

  return (
    // No clipping here: the phone's toolbar sticks to the page (overflow makes
    // a scroll box) and the search's focus ring isn't cut. The table's card
    // clips its own corners.
    <div ref={top}>
      {compact ? (
        <DataTableMobileToolbar
          table={table}
          columnsConfig={countedConfig}
          hasCardView={!!renderCard}
          viewMode={viewMode}
          setViewMode={chooseViewMode}
          loading={loading}
        />
      ) : (
        <DataTableToolbar
          table={table}
          columnsConfig={countedConfig}
          setDensity={setDensity}
          currentDensity={density}
          hasCardView={!!renderCard}
          viewMode={viewMode}
          setViewMode={chooseViewMode}
          loading={loading || fetching}
        />
      )}

      <div
        className={cn(
          "relative flex flex-col",
          isTable ? "overflow-hidden rounded-xl border bg-card shadow-xs" : "gap-4"
        )}
      >
        {refreshing && (
          <div className="absolute inset-x-0 top-0 z-5 h-0 overflow-visible">
            <Progress value={null} className="h-0.5 bg-transparent delay-300" />
          </div>
        )}
        {isTable ? (
          <ScrollArea
            ref={scroller}
            // The bars show on hover and while scrolling: always there, the
            // thin vertical one read as a stray line beside the last column.
            type="hover"
            scrollHideDelay={700}
            className={cn(
              // The header stays while a long page scrolls inside; the bars
              // pass over the pinned columns, never under them.
              "relative [&>[data-slot=scroll-area-scrollbar]]:z-10 [&>[data-slot=scroll-area-viewport]]:max-h-[max(28rem,calc(100dvh-12rem))]",
              wrapperClassName
            )}
          >
            <Table className={className}>
              {/* One line under the header: the cells draw it (the row's border would double it). */}
              <TableHeader className={cn("[&_tr]:border-0", tableHeaderClassName)}>
                <TableRow
                  ref={headRow}
                  className={cn(
                    "border-0 hover:bg-transparent [&>th]:sticky [&>th]:top-0 [&>th]:z-2 [&>th]:h-11 [&>th]:bg-card [&>th]:shadow-[inset_0_-1px_0_var(--color-border)]",
                    edgePadding
                  )}
                >
                  {orderedHeaders.map((header) => {
                    const pin = pins[header.column.id] ?? null;
                    return (
                      <TableHead
                        key={header.id}
                        colSpan={header.colSpan}
                        data-column-id={header.column.id}
                        // Pinned headers stick both ways and keep the line under the header.
                        style={pin ? { ...pinnedStyle(pin, HEADER_LINE), top: 0, zIndex: 3 } : undefined}
                      >
                        {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                      </TableHead>
                    );
                  })}
                </TableRow>
              </TableHeader>
              <TableBody>
                {firstLoad ? (
                  Array.from({ length: Math.min(table.state.pagination.pageSize, 8) }, (_, index) => (
                    <TableRow
                      key={index}
                      aria-hidden
                      className={cn(
                        "border-0 hover:bg-transparent [&>td]:border-b [&>td]:bg-card",
                        edgePadding,
                        ROW_DENSITY[density],
                        SKELETON_ROW_HEIGHT[density]
                      )}
                    >
                      {orderedHeaders.map(({ column }, cellIndex) => (
                        <TableCell key={column.id} style={pinnedStyle(pins[column.id] ?? null)}>
                          <Skeleton
                            className="h-3.5"
                            style={{ width: `${48 + ((index * 7 + cellIndex * 13) % 40)}%` }}
                          />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : rows.length > 0 ? (
                  rows.map((row) => (
                    <TableRow
                      key={row.id}
                      data-state={row.getIsSelected() && "selected"}
                      tabIndex={onRowClick ? 0 : undefined}
                      onClick={onRowClick ? rowClick(row) : undefined}
                      onKeyDown={onRowClick ? rowKeys(row) : undefined}
                      className={cn(
                        ROW_DENSITY[density],
                        // Opaque cells, so the pinned ones cover what scrolls under them.
                        // Lines on the cells, not the row: the pinned cells' own background
                        // would cover a row's border and leave it in another shade.
                        "border-0 hover:bg-transparent [&>td]:border-b [&>td]:bg-card last:[&>td]:border-b-0 hover:[&>td]:bg-[color-mix(in_oklch,var(--color-muted)_70%,var(--color-card))] data-[state=selected]:[&>td]:bg-muted",
                        edgePadding,
                        onRowClick &&
                          // The focus mark is drawn by the first cell (its shadow may be the pinned line).
                          "cursor-pointer outline-none [&>td:first-child]:relative focus-visible:[&>td]:bg-[color-mix(in_oklch,var(--color-muted)_70%,var(--color-card))] focus-visible:[&>td:first-child]:before:absolute focus-visible:[&>td:first-child]:before:inset-y-0 focus-visible:[&>td:first-child]:before:left-0 focus-visible:[&>td:first-child]:before:w-0.5 focus-visible:[&>td:first-child]:before:bg-primary"
                      )}
                    >
                      {orderedCells(row).map((cell) => (
                        <PinnedCellContext.Provider key={cell.id} value={pins[cell.column.id] ?? null}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </PinnedCellContext.Provider>
                      ))}
                    </TableRow>
                  ))
                ) : (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={visibleColumns.length || columns.length} className="h-64 text-center">
                      {emptyState}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            <ScrollBar orientation="horizontal" className="z-10" />
          </ScrollArea>
        ) : (
          <div
            className={cn("grid grid-cols-1 gap-3 p-1 sm:grid-cols-2 lg:grid-cols-3", cardsContainerClassName, wrapperClassName)}
          >
            {firstLoad ? (
              Array.from({ length: 6 }, (_, index) => (
                <Skeleton key={index} aria-hidden className="h-44 rounded-xl" />
              ))
            ) : rows.length > 0 ? (
              rows.map((row) => (
                <div
                  key={row.id}
                  onClick={onRowClick ? rowClick(row) : undefined}
                  className={cn(onRowClick && "cursor-pointer")}
                >
                  {renderCard!(row)}
                </div>
              ))
            ) : (
              <div className="col-span-full flex h-64 items-center justify-center rounded-lg p-4 text-center">
                {emptyState}
              </div>
            )}
          </div>
        )}

        {compact ? (
          <DataTableLoadMore table={table} maxPageSize={maxPageSize} fetching={fetching} />
        ) : (
          (rows.length > 0 || firstLoad || table.getRowCount() > 0) && (
            <div className={cn(isTable ? "border-t bg-card px-4 py-2" : "px-1")}>
              <DataTablePagination table={table} onPageChange={toTop} loading={firstLoad} />
            </div>
          )
        )}
      </div>
    </div>
  );
}
