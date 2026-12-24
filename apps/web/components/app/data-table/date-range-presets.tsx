import type { DateRange } from "react-day-picker";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import type { DatePreset } from "./constants/date-preset";
import { samePeriod } from "./date-range";

export function DatePresets({
  selected,
  onSelect,
  presets,
}: {
  selected: DateRange | undefined;
  onSelect: (date: DateRange | undefined) => void;
  presets: DatePreset[];
}) {
  return (
    <div className="p-3 flex flex-col gap-3">
      <h3 className="text-xs mx-3 text-muted-foreground uppercase">
        Períodos rápidos
      </h3>
      <div className="flex flex-col gap-1">
        {presets.map(({ label, shortcut, from, to }) => {
          const isActive = samePeriod(selected, from, to);
          return (
            <Button
              key={label}
              variant={isActive ? "default" : "ghost"}
              onClick={() => onSelect({ from, to })}
              size="sm"
              className="w-full gap-6 flex items-center justify-between"
            >
              <span>{label}</span>
              <Kbd>
                {shortcut}
              </Kbd>
            </Button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Phones: the quick periods as chips in a row that scrolls. (A Select opened
 * its list outside the drawer, which swallowed the taps.)
 */
export function PresetChips({
  selected,
  onSelect,
  presets,
  clearable,
}: {
  selected: DateRange | undefined;
  onSelect: (date: DateRange | undefined) => void;
  presets: DatePreset[];
  clearable: boolean;
}) {
  return (
    <div
      role="group"
      aria-label="Períodos rápidos"
      className="flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] scroll-fade-x"
    >
      {presets.map(({ label, from, to }) => {
        const active = samePeriod(selected, from, to);
        return (
          <Button
            key={label}
            size="sm"
            variant={active ? "default" : "outline"}
            aria-pressed={active}
            className="h-9 shrink-0 rounded-full px-4"
            onClick={() => onSelect(active && clearable ? undefined : { from, to })}
          >
            {label}
          </Button>
        );
      })}
    </div>
  );
}

