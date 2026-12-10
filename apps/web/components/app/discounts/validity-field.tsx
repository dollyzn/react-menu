"use client";

import { addDays, endOfMonth, format, startOfDay } from "date-fns";
import { ptBR } from "date-fns/locale";
import { CalendarRange, ChevronsUpDown } from "lucide-react";
import { DateRangePicker } from "@/components/app/data-table/data-table-date-range-filter";
import type { DatePreset } from "@/components/app/data-table/constants/date-preset";
import { Button } from "@/components/ui/button";
import { toLocalDate } from "@/lib/report-period";

/** Periods that start today, for something that is about to run. */
function upcomingPresets(now = new Date()): DatePreset[] {
  const today = startOfDay(now);
  return [
    { label: "Só hoje", from: today, to: today, shortcut: "h" },
    { label: "Próximos 7 dias", from: today, to: addDays(today, 6), shortcut: "s" },
    { label: "Próximos 30 dias", from: today, to: addDays(today, 29), shortcut: "m" },
    { label: "Até o fim do mês", from: today, to: endOfMonth(today), shortcut: "f" },
  ];
}

const day = (value: string) => format(toLocalDate(value), "dd/MM/yyyy", { locale: ptBR });

/** "De 01/12 a 24/12", "A partir de 01/12", "Até 24/12", or "Sem data para acabar". */
export function validityLabel(startsOn: string | null, endsOn: string | null) {
  if (startsOn && endsOn) return startsOn === endsOn ? `Só em ${day(startsOn)}` : `De ${day(startsOn)} a ${day(endsOn)}`;
  if (startsOn) return `A partir de ${day(startsOn)}`;
  if (endsOn) return `Até ${day(endsOn)}`;
  return "Sempre (sem data para acabar)";
}

/**
 * The business days something runs, both included; empty: always, only a
 * start: from that day on. Days before today can't be picked.
 */
export function ValidityField({
  id,
  startsOn,
  endsOn,
  onChange,
  disabled,
  invalid,
}: {
  id?: string;
  startsOn: string | null;
  endsOn: string | null;
  onChange: (range: { startsOn: string | null; endsOn: string | null }) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const value =
    startsOn || endsOn
      ? { from: startsOn ? toLocalDate(startsOn) : undefined, to: endsOn ? toLocalDate(endsOn) : undefined }
      : undefined;
  return (
    <DateRangePicker
      title="Período de validade"
      description="Os dias em que vale (o último dia inclusive). Sem período, vale sempre."
      value={value}
      presets={upcomingPresets()}
      disabled={{ before: startOfDay(new Date()) }}
      onChange={(range) =>
        onChange({
          startsOn: range?.from ? format(range.from, "yyyy-MM-dd") : null,
          endsOn: range?.to ? format(range.to, "yyyy-MM-dd") : null,
        })
      }
      trigger={
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          aria-invalid={invalid}
          className="w-full justify-start font-normal"
        />
      }
    >
      <CalendarRange className="text-muted-foreground" />
      <span className="flex-1 truncate text-left">{validityLabel(startsOn, endsOn)}</span>
      <ChevronsUpDown className="text-muted-foreground" />
    </DateRangePicker>
  );
}
