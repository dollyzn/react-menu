import { useState } from "react";
import { CalendarIcon } from "lucide-react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import type { DateRange, Matcher } from "react-day-picker";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function CustomDateRange({
  selected,
  onSelect,
  hasSelectedValues,
  clearable,
  disabled,
  onClear,
  onApply,
}: {
  selected: DateRange | undefined;
  onSelect: (date: DateRange | undefined) => void;
  hasSelectedValues: boolean;
  clearable: boolean;
  disabled?: Matcher | Matcher[];
  onClear: () => void;
  onApply: () => void;
}) {
  const [startOpen, setStartOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);

  function formatDatePt(date: Date | undefined): string {
    if (!date) {
      return "";
    }
    return format(date, "d 'de' MMMM 'de' yyyy", { locale: ptBR });
  }

  const disabledStartDate = [...[disabled ?? []].flat(), ...(selected?.to ? [{ after: selected.to }] : [])];
  const disabledEndDate = [...[disabled ?? []].flat(), ...(selected?.from ? [{ before: selected.from }] : [])];

  return (
    <div className="p-3 flex flex-col gap-3">
      <h4 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
        Período personalizado
      </h4>
      <div className="grid sm:grid-cols-2 gap-3">
        <div className="flex flex-col gap-2">
          <Label
            htmlFor="start-date"
            className="text-xs text-muted-foreground px-1"
          >
            Data inicial
          </Label>

          <Popover open={startOpen} onOpenChange={setStartOpen}>
            <PopoverTrigger
              render={
                <Button
                  variant="outline"
                  id="date-picker"
                  className="w-full justify-between font-normal"
                />
              }
            >
              {selected?.from ? formatDatePt(selected.from) : "Selecionar data"}
              <CalendarIcon className="size-3.5" />
            </PopoverTrigger>
            <PopoverContent className="w-auto overflow-hidden p-0" align="end">
              <Calendar
                mode="single"
                selected={selected?.from}
                defaultMonth={selected?.from || selected?.to || undefined}
                captionLayout="dropdown"
                onSelect={(date) => {
                  onSelect({
                    from: date,
                    to: selected?.to,
                  });
                }}
                locale={ptBR}
                disabled={disabledStartDate}
              />
            </PopoverContent>
          </Popover>

          {selected?.from && (
            <div className="text-muted-foreground px-1 text-xs">
              Início em{" "}
              <span className="font-medium">{formatDatePt(selected.from)}</span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <Label
            htmlFor="end-date"
            className="text-xs text-muted-foreground px-1"
          >
            Data final
          </Label>

          <Popover open={endOpen} onOpenChange={setEndOpen}>
            <PopoverTrigger
              render={
                <Button
                  variant="outline"
                  id="date-picker"
                  className="w-full justify-between font-normal"
                />
              }
            >
              {selected?.to ? formatDatePt(selected.to) : "Selecionar data"}
              <CalendarIcon className="size-3.5" />
            </PopoverTrigger>
            <PopoverContent className="w-auto overflow-hidden p-0" align="end">
              <Calendar
                mode="single"
                selected={selected?.to}
                defaultMonth={selected?.to || selected?.from || undefined}
                captionLayout="dropdown"
                onSelect={(date) => {
                  onSelect({
                    from: selected?.from,
                    to: date,
                  });
                }}
                locale={ptBR}
                disabled={disabledEndDate}
              />
            </PopoverContent>
          </Popover>

          {selected?.to && (
            <div className="text-muted-foreground px-1 text-xs">
              Fim em{" "}
              <span className="font-medium">{formatDatePt(selected.to)}</span>
            </div>
          )}
        </div>
      </div>

      <div className="flex gap-2 justify-end">
        <Button
          variant="default"
          size="sm"
          className="text-xs"
          onClick={onApply}
        >
          Aplicar
        </Button>

        {clearable && (
          <Button
            variant="outline"
            size="sm"
            className="text-xs"
            onClick={onClear}
            disabled={!hasSelectedValues}
          >
            Limpar
          </Button>
        )}
      </div>
    </div>
  );
}

