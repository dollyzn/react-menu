import type { RowData } from "@tanstack/react-table";
import { Columns3, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OptionList } from "@/components/app/option-list";
import { Popover, PopoverContent } from "@/components/ui/popover";
import type { DataTableInstance } from "./types";
import { filterOption, SEARCH_THRESHOLD, ToolbarTrigger, PopoverHeading } from "./data-table-filter-parts";

interface DataTableViewOptionsProps<TData extends RowData> {
  table: DataTableInstance<TData>;
}

/** Which columns the table shows (kept per table in localStorage). */
export default function DataTableViewOptions<TData extends RowData>({ table }: DataTableViewOptionsProps<TData>) {
  const columns = table
    .getAllColumns()
    .filter((column) => typeof column.accessorFn !== "undefined" && column.getCanHide());
  const visible = columns.filter((column) => column.getIsVisible()).length;
  const hidden = columns.length - visible;
  const showAll = () => columns.forEach((column) => column.toggleVisibility(true));

  return (
    <Popover modal>
      <ToolbarTrigger
        icon={Columns3}
        label="Colunas"
        summary={hidden > 0 ? (hidden === 1 ? "1 oculta" : `${hidden} ocultas`) : undefined}
        active={hidden > 0}
        ariaLabel={hidden > 0 ? `Colunas: ${hidden} ocultas` : "Colunas"}
      />
      <PopoverContent align="end" className="w-auto min-w-56 max-w-72 p-0" sideOffset={8}>
        <OptionList
          label="Colunas"
          heading={<PopoverHeading hint={`${visible} de ${columns.length}`}>Colunas</PopoverHeading>}
          searchPlaceholder={columns.length >= SEARCH_THRESHOLD ? "Buscar colunas…" : undefined}
          empty="Nenhuma coluna encontrada."
          separated
          className="max-h-[min(28rem,60vh)]"
          groups={[
            {
              id: "all",
              options: [
                filterOption({
                  id: "__all__",
                  option: { label: "Mostrar todas" },
                  action: true,
                  multiple: true,
                  selected: hidden === 0,
                  indeterminate: hidden > 0 && visible > 0,
                  // Only shows: hiding every column would leave an empty table.
                  onSelect: showAll,
                }),
              ],
            },
            {
              id: "columns",
              options: columns.map((column) => {
                const isVisible = column.getIsVisible();
                return filterOption({
                  id: column.id,
                  option: { label: column.columnDef.meta?.name ?? column.id },
                  multiple: true,
                  selected: isVisible,
                  // Keep at least one column on screen.
                  onSelect: () => (isVisible && visible === 1 ? undefined : column.toggleVisibility(!isVisible)),
                });
              }),
            },
          ]}
        >
          {hidden > 0 && (
            <div className="flex justify-end border-t px-2 py-1.5">
              <Button variant="ghost" size="xs" onClick={showAll}>
                <RotateCcw /> Restaurar
              </Button>
            </div>
          )}
        </OptionList>
      </PopoverContent>
    </Popover>
  );
}
