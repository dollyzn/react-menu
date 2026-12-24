"use client";

import type { RowData } from "@tanstack/react-table";
import { X } from "lucide-react";
import type { DateRange } from "react-day-picker";
import { Button } from "@/components/ui/button";
import type { ColumnsConfig, DataTableInstance } from "./types";
import { rangeSummary } from "./date-range";
import { flattenOptions, hasValue } from "./data-table-filter-parts";

/** One chip per value in use (a date range is one); ✕ takes it off. */
export function ActiveFilterChips<TData extends RowData>({
  table,
  configs,
  onClear,
}: {
  table: DataTableInstance<TData>;
  configs: ColumnsConfig[];
  onClear: () => void;
}) {
  const chips = table.state.columnFilters.flatMap((filter) => {
    const config = configs.find((c) => c.key === filter.id);
    const column = table.getColumn(filter.id);
    if (!config || !column || !hasValue(filter.value)) return [];
    // As the desktop button names it: the config's title first.
    const name = config.title ?? column.columnDef.meta?.name ?? filter.id;
    const options = flattenOptions(config.filterOptions, config.grouped);
    const labelOf = (value: unknown) => options.find((o) => String(o.value) === String(value))?.label ?? String(value);

    if (Array.isArray(filter.value)) {
      const values = filter.value as unknown[];
      return values.map((value) => ({
        key: `${filter.id}:${String(value)}`,
        name,
        label: labelOf(value),
        remove: () => {
          const rest = values.filter((v) => v !== value);
          column.setFilterValue(rest.length ? rest : undefined);
        },
      }));
    }
    const label =
      config.type === "date-range" ? (rangeSummary(filter.value as DateRange) ?? name) : labelOf(filter.value);
    return [{ key: filter.id, name, label, remove: () => column.setFilterValue(undefined) }];
  });

  if (chips.length === 0) return null;
  return (
    <ul aria-label="Filtros em uso" className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
      {chips.map((chip) => (
        <li key={chip.key} className="min-w-0">
          <Button
            variant="outline"
            size="xs"
            className="max-w-full rounded-full pr-1.5 font-normal"
            aria-label={`Tirar o filtro ${chip.name}: ${chip.label}`}
            onClick={chip.remove}
          >
            <span className="truncate">{chip.label}</span>
            <X className="text-muted-foreground" />
          </Button>
        </li>
      ))}
      {chips.length > 1 && (
        <li>
          <Button
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            onClick={onClear}
          >
            Limpar tudo
          </Button>
        </li>
      )}
    </ul>
  );
}
