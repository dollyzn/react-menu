"use client";

import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DAY_NAMES, DAY_SHORT, WEEK_ORDER } from "@/lib/opening-hours";
import { cn } from "@/lib/utils";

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
 * The days a promotion runs: quick choices on top, then each day as a pill
 * that is clearly on (filled) or off.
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
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {PRESETS.map((preset) => {
          const active = same(value, preset.days);
          return (
            <Button
              key={preset.label}
              type="button"
              size="xs"
              variant={active ? "secondary" : "ghost"}
              className={cn("rounded-full", active && "text-primary")}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onChange(preset.days)}
            >
              {preset.label}
            </Button>
          );
        })}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">{summary(value)}</span>
      </div>
      <ToggleGroup
        aria-label="Dias da semana"
        multiple
        value={value.map(String)}
        onValueChange={(next: string[]) => onChange(next.map(Number))}
        disabled={disabled}
        spacing={1}
        className="grid w-full grid-cols-7 gap-1.5"
      >
        {WEEK_ORDER.map((day) => (
          <ToggleGroupItem
            key={day}
            value={String(day)}
            aria-label={DAY_NAMES[day]}
            aria-invalid={invalid || undefined}
            className={cn(
              "h-10 w-full rounded-full border border-input text-xs font-semibold text-muted-foreground transition-colors sm:text-sm",
              "aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground hover:aria-pressed:bg-primary/90 hover:aria-pressed:text-primary-foreground"
            )}
          >
            {DAY_SHORT[day]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
