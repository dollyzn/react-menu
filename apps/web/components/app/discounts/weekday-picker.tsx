"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DAY_NAMES, DAY_SHORT, WEEK_ORDER } from "@/lib/opening-hours";

const PRESETS = [
  { label: "Todos os dias", days: [0, 1, 2, 3, 4, 5, 6] },
  { label: "Seg a Sex", days: [1, 2, 3, 4, 5] },
  { label: "Fim de semana", days: [0, 6] },
];

const same = (a: number[], b: number[]) => a.length === b.length && a.every((day) => b.includes(day));

/** "Todos os dias", "4 dias", "Só sábado". */
function summary(days: number[]) {
  if (days.length === 7) return "Todos os dias";
  if (days.length === 0) return "Nenhum dia";
  if (days.length === 1) return `Só ${DAY_NAMES[days[0]].toLowerCase()}`;
  return `${days.length} dias por semana`;
}

/**
 * The days a promotion runs: the system's `ToggleGroup` (outline, joined),
 * one item per day, and the usual sets as a second group above it.
 */
export function WeekdayPicker({
  value,
  onChange,
  disabled,
  invalid,
}: {
  value: number[];
  onChange: (days: number[]) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const preset = PRESETS.find((row) => same(value, row.days));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup
          aria-label="Atalhos de dias"
          variant="outline"
          size="sm"
          value={preset ? [preset.label] : []}
          onValueChange={(next: string[]) => {
            const picked = PRESETS.find((row) => row.label === next[0]);
            if (picked) onChange(picked.days);
          }}
          disabled={disabled}
        >
          {PRESETS.map((row) => (
            <ToggleGroupItem key={row.label} value={row.label}>
              {row.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span className="text-xs text-muted-foreground tabular-nums">{summary(value)}</span>
      </div>
      <ToggleGroup
        aria-label="Dias da semana"
        variant="outline"
        multiple
        spacing={0}
        value={value.map(String)}
        onValueChange={(next: string[]) => onChange(next.map(Number))}
        disabled={disabled}
        className="w-full"
      >
        {WEEK_ORDER.map((day) => (
          <ToggleGroupItem
            key={day}
            value={String(day)}
            aria-label={DAY_NAMES[day]}
            aria-invalid={invalid || undefined}
            className="flex-1"
          >
            {DAY_SHORT[day]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
