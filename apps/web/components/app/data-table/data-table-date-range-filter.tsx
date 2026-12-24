import type { RowData } from "@tanstack/react-table";
import { CalendarIcon, ChevronsUpDown } from "lucide-react";
import { format, isEqual } from "date-fns";
import type { DateRange } from "react-day-picker";
import { cn } from "@/lib/utils";
import type { Column } from "@/components/app/data-table/features";
import { Button } from "@/components/ui/button";
import { datePresets, type DatePreset } from "./constants/date-preset";
import { FilterSummary, filterTriggerClassName } from "./data-table-filter-parts";
import { DateRangePicker } from "./date-range-picker";

interface DataTableDateRangeFilterProps<TData extends RowData, TValue> {
  column?: Column<TData, TValue>;
  title?: string;
  presets?: DatePreset[];
}

export function DataTableDateRangeFilter<TData extends RowData, TValue>({
  column,
  title,
  presets = datePresets(),
}: DataTableDateRangeFilterProps<TData, TValue>) {
  // The column filter (from the URL) is the source of truth: no local copy
  // that "Limpar" or a reload could leave stale.
  const dateRange: DateRange = (column?.getFilterValue() as DateRange | undefined) ?? {
    from: undefined,
    to: undefined,
  };
  const columnName = title || column?.columnDef.meta?.name || "Data";
  const hasSelectedValues = Boolean(dateRange.from || dateRange.to);

  const formatDateRange = () => {
    if (dateRange.from && dateRange.to) {
      return isEqual(dateRange.from, dateRange.to)
        ? format(dateRange.from, "dd/MM/yyyy")
        : `${format(dateRange.from, "dd/MM/yyyy")} - ${format(
            dateRange.to,
            "dd/MM/yyyy"
          )}`;
    } else if (dateRange.from) {
      return `A partir de ${format(dateRange.from, "dd/MM/yyyy")}`;
    } else if (dateRange.to) {
      return `Até ${format(dateRange.to, "dd/MM/yyyy")}`;
    }
    return "";
  };

  return (
    <DateRangePicker
      title={`Filtrar por ${columnName}`}
      value={dateRange}
      onChange={(range) => column?.setFilterValue(range?.from || range?.to ? range : undefined)}
      presets={presets}
      trigger={
        <Button
          variant="outline"
          size="sm"
          className={filterTriggerClassName(hasSelectedValues)}
          aria-label={`Filtrar por ${columnName.toLowerCase()}`}
        />
      }
    >
      <CalendarIcon className={cn(hasSelectedValues && "text-primary")} />
      <span className="first-letter:uppercase">{columnName}</span>
      {hasSelectedValues && <FilterSummary>{formatDateRange()}</FilterSummary>}
      <ChevronsUpDown className="opacity-50" />
    </DateRangePicker>
  );
}
