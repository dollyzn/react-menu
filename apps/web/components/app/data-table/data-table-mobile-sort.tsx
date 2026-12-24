"use client";

import type { RowData } from "@tanstack/react-table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import type { DataTableInstance } from "./types";

/**
 * Ordering as a list of columns; the chosen one holds its direction, named
 * by what the column holds ("Mais recentes", "Maior", "A–Z").
 */
export function SortSection<TData extends RowData>({ table }: { table: DataTableInstance<TData> }) {
  const columns = sortableColumns(table);
  const sorted = columns.find((column) => column.getIsSorted());
  const direction = sorted?.getIsSorted() || undefined;
  return (
    <RadioGroup
      aria-label="Ordenar por"
      value={sorted?.id ?? null}
      onValueChange={(id) => {
        const column = columns.find((c) => c.id === id);
        column?.toggleSorting(FIRST_DESC[sortKind(table, column.id)]);
      }}
      className="gap-0 divide-y overflow-hidden rounded-lg border"
    >
      {columns.map((column) => {
        const on = column === sorted;
        const kind = sortKind(table, column.id);
        const labels = DIRECTIONS[kind];
        return (
          <div key={column.id} className={cn("flex min-h-11 items-center gap-2 pr-1.5", on && "bg-muted/50")}>
            <label className="flex h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 text-sm">
              <RadioGroupItem value={column.id} />
              <span className={cn("truncate", on && "font-medium")}>{nameOf(column)}</span>
            </label>
            {on && direction && (
              <ToggleGroup
                aria-label={`Direção de ${nameOf(column).toLowerCase()}`}
                variant="outline"
                size="sm"
                spacing={0}
                className="shrink-0 bg-background"
                value={[direction]}
                onValueChange={(value) => value[0] && column.toggleSorting(value[0] === "desc")}
              >
                {(FIRST_DESC[kind] ? (["desc", "asc"] as const) : (["asc", "desc"] as const)).map((dir) => (
                  <ToggleGroupItem key={dir} value={dir} className="px-2">
                    {labels[dir]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
          </div>
        );
      })}
    </RadioGroup>
  );
}

type SortKind = "date" | "number" | "text";

/** The direction in the column's own words. */
export const DIRECTIONS: Record<SortKind, Record<"asc" | "desc", string>> = {
  date: { desc: "Mais recentes", asc: "Mais antigos" },
  number: { desc: "Maior", asc: "Menor" },
  text: { asc: "A–Z", desc: "Z–A" },
};
/** Where a column starts when picked: newest and biggest first, text from A. */
const FIRST_DESC: Record<SortKind, boolean> = { date: true, number: true, text: false };

/** What a column holds, read from the first row (dates come as ISO strings), or from its id. */
export function sortKind<TData extends RowData>(table: DataTableInstance<TData>, columnId: string): SortKind {
  const value = table.getCoreRowModel().rows[0]?.getValue(columnId);
  if (typeof value === "number") return "number";
  if (value instanceof Date || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value))) return "date";
  if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) return "number";
  if (value !== undefined && value !== null) return "text";
  // No rows to look at: the column's name tells.
  if (/(At|date|Date)$/.test(columnId)) return "date";
  if (/(price|total|amount|due|paid|count|quantity|stock)/i.test(columnId)) return "number";
  return "text";
}

export function sortableColumns<TData extends RowData>(table: DataTableInstance<TData>) {
  return table.getAllColumns().filter((column) => typeof column.accessorFn !== "undefined" && column.getCanSort());
}

export function nameOf(column: { id: string; columnDef: { meta?: { name?: string } } }) {
  return column.columnDef.meta?.name ?? column.id;
}
