"use client";

import type { RowData } from "@tanstack/react-table";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, LayoutGrid, ListFilter, Table2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { DataTableSearch } from "./data-table-search";
import { useLastValue } from "@/hooks/use-last-value";
import { cn } from "@/lib/utils";
import type { ColumnsConfig, DataTableInstance, ViewMode } from "./types";
import { flattenOptions, hasValue } from "./data-table-filter-parts";
import { ActiveFilterChips } from "./data-table-mobile-chips";
import { FilterSection, Section } from "./data-table-mobile-filters";
import { DIRECTIONS, SortSection, nameOf, sortKind, sortableColumns } from "./data-table-mobile-sort";

type Panel = "filters" | "sort";

interface DataTableMobileToolbarProps<TData extends RowData> {
  table: DataTableInstance<TData>;
  columnsConfig?: ColumnsConfig[];
  hasCardView: boolean;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  /** Rows still on their way (the count may be about to change). */
  loading?: boolean;
}

const plural = (count: number) => (count === 1 ? "1 resultado" : `${count} resultados`);

/**
 * Phones: one quiet row that stays under the header while the list scrolls
 * (the search, then "Filtros" and "Ordenar", which open a drawer), and under
 * it the filters in use (✕ takes one off) and how many results there are.
 * The drawer is built from the same `columnsConfig` the desktop toolbar
 * uses; filters apply as they are picked, as on the desktop.
 */
export function DataTableMobileToolbar<TData extends RowData>({
  table,
  columnsConfig = [],
  hasCardView,
  viewMode,
  setViewMode,
  loading,
}: DataTableMobileToolbarProps<TData>) {
  const [panel, setPanel] = useState<Panel | null>(null);
  // The drawer keeps its content while it slides away.
  const shown = useLastValue(panel);
  const [sentinel, stuck] = useStuck();

  const searchConfig = columnsConfig.find((config) => config.searchable && table.getColumn(config.key));
  const filterConfigs = columnsConfig.filter((config) => !config.searchable && table.getColumn(config.key));
  const sortable = sortableColumns(table);
  const sorted = sortable.find((column) => column.getIsSorted());
  const direction = sorted?.getIsSorted();
  // Only what the drawer shows: the count, its chips and both "Limpar" agree.
  const own = (id: string) => filterConfigs.some((config) => config.key === id);
  const activeCount = table.state.columnFilters.filter((filter) => own(filter.id) && hasValue(filter.value)).length;
  const clearFilters = () => table.setColumnFilters((filters) => filters.filter((filter) => !own(filter.id)));
  const count = loading && table.getRowCount() === 0 ? "Carregando…" : plural(table.getRowCount());

  useFilterDefaults(table, filterConfigs);

  return (
    <>
      <div ref={sentinel} aria-hidden className="h-px" />
      {/* Below the panel's header (h-12), which stays on screen too. */}
      <div
        className={cn(
          "sticky top-12 z-6 -mt-px flex items-center gap-2 bg-background/90 py-2 backdrop-blur-md transition-shadow duration-200",
          stuck && "shadow-[0_1px_0_var(--border)]"
        )}
      >
        {searchConfig && (
          <DataTableSearch
            table={table}
            columnId={searchConfig.key}
            wrapperClassName="min-w-0 flex-1"
            className="h-9"
          />
        )}

        {filterConfigs.length === 0 && hasCardView ? (
          // Nothing to filter: no drawer with a lone section, the view switches here.
          <Button
            variant="outline"
            size="icon-lg"
            className="shrink-0"
            aria-label={viewMode === "cards" ? "Exibir como tabela" : "Exibir como cartões"}
            onClick={() => setViewMode(viewMode === "cards" ? "table" : "cards")}
          >
            {viewMode === "cards" ? <Table2 /> : <LayoutGrid />}
          </Button>
        ) : filterConfigs.length > 0 && (
          <Button
            variant="outline"
            size="icon-lg"
            className={cn("relative shrink-0", activeCount > 0 && "border-primary/40 bg-primary/5")}
            aria-haspopup="dialog"
            aria-label={activeCount > 0 ? `Filtros (${activeCount} em uso)` : "Filtros"}
            onClick={() => setPanel("filters")}
          >
            <ListFilter className={cn(activeCount > 0 && "text-primary")} />
            {activeCount > 0 && (
              <span
                aria-hidden
                className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground tabular-nums ring-2 ring-background"
              >
                {activeCount}
              </span>
            )}
          </Button>
        )}

        {sortable.length > 0 && (
          <Button
            variant="outline"
            size="lg"
            className="max-w-32 min-w-0 shrink-0"
            aria-haspopup="dialog"
            aria-label={
              sorted && direction
                ? `Ordenar: ${nameOf(sorted)}, ${DIRECTIONS[sortKind(table, sorted.id)][direction].toLowerCase()}`
                : "Ordenar"
            }
            onClick={() => setPanel("sort")}
          >
            {direction === "asc" ? <ArrowUp /> : <ArrowDown />}
            <span className="truncate">{sorted ? nameOf(sorted) : "Ordenar"}</span>
          </Button>
        )}
      </div>

      <div className="flex min-h-7 items-start gap-2 pb-3">
        <ActiveFilterChips table={table} configs={filterConfigs} onClear={clearFilters} />
        <p
          className="ml-auto flex h-6 shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
          aria-live="polite"
        >
          {loading && <Spinner className="size-3" aria-hidden />}
          {count}
        </p>
      </div>

      <Drawer open={panel !== null} onOpenChange={(open) => !open && setPanel(null)}>
        <DrawerContent className="max-h-[85dvh]">
          <DrawerHeader className="flex-row items-center justify-between gap-2 pb-4 text-left">
            <div className="flex flex-col gap-0.5">
              <DrawerTitle>{shown === "sort" ? "Ordenar" : "Filtros"}</DrawerTitle>
              <DrawerDescription>
                {shown === "sort" ? "A ordem da lista." : "Valem assim que você escolhe."}
              </DrawerDescription>
            </div>
            {shown === "filters" && activeCount > 0 && (
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={clearFilters}>
                Limpar
              </Button>
            )}
          </DrawerHeader>

          <div className="relative flex flex-col gap-6 overflow-y-auto px-4 pb-2">
            {shown === "filters" &&
              filterConfigs.map((config) => <FilterSection key={config.key} table={table} config={config} />)}
            {shown === "sort" && <SortSection table={table} />}
            {shown === "filters" && hasCardView && (
              <Section title="Exibir como">
                <ToggleGroup
                  aria-label="Exibir como"
                  variant="outline"
                  size="lg"
                  spacing={0}
                  className="w-full"
                  value={[viewMode]}
                  onValueChange={(value) => value[0] && setViewMode(value[0] as ViewMode)}
                >
                  <ToggleGroupItem value="cards" className="flex-1">
                    <LayoutGrid /> Cartões
                  </ToggleGroupItem>
                  <ToggleGroupItem value="table" className="flex-1">
                    <Table2 /> Tabela
                  </ToggleGroupItem>
                </ToggleGroup>
              </Section>
            )}
          </div>

          <DrawerFooter className="border-t pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <Button size="lg" onClick={() => setPanel(null)}>
              {loading && <Spinner aria-hidden />}
              Ver {plural(table.getRowCount())}
            </Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    </>
  );
}

/* ---------- Sticky row ---------- */

/** Whether the row has reached the header: a line under it shows then. */
function useStuck() {
  const sentinel = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(false);
  useEffect(() => {
    const node = sentinel.current;
    if (!node) return;
    // The header is 48px tall: past it, the row is stuck.
    const observer = new IntersectionObserver(([entry]) => setValue(!entry.isIntersecting), {
      rootMargin: "-49px 0px 0px 0px",
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [sentinel, value] as const;
}

/**
 * The options' defaults (`defaultOption`), as the desktop filters apply them
 * when they show up: here the filters live in the drawer, so the toolbar
 * applies them once.
 */
function useFilterDefaults<TData extends RowData>(table: DataTableInstance<TData>, configs: ColumnsConfig[]) {
  const applied = useRef(new Set<string>());
  useEffect(() => {
    const defaults: { id: string; value: unknown }[] = [];
    for (const config of configs) {
      if (applied.current.has(config.key) || config.type === "date-range") continue;
      const options = flattenOptions(config.filterOptions, config.grouped).filter((o) => o?.defaultOption);
      if (options.length === 0) continue;
      applied.current.add(config.key);
      defaults.push({
        id: config.key,
        value: config.type === "select" ? String(options[0].value) : options.map((o) => String(o.value)),
      });
    }
    if (defaults.length === 0) return;
    // One write: the URL state resolves each call against the same state, so
    // one call per column would keep only the last.
    table.setColumnFilters((filters) => [
      ...filters,
      ...defaults.filter((d) => !filters.some((f) => f.id === d.id && hasValue(f.value))),
    ]);
  }, [configs, table]);
}
