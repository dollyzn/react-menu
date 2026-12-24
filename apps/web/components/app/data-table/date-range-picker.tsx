import { useCallback, useEffect, useState } from "react";
import { ptBR } from "date-fns/locale";
import type { DateRange, Matcher } from "react-day-picker";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { isKeyPress } from "@/lib/key-event";
import { datePresets, type DatePreset } from "./constants/date-preset";
import { rangeSummary, samePeriod } from "./date-range";
import { DatePresets, PresetChips } from "./date-range-presets";
import { CustomDateRange } from "./date-range-custom";

/**
 * Quick periods (with keyboard shortcuts), a calendar and a custom range, in
 * a popover (a drawer on phones). Controlled: `onChange` gets every change,
 * `undefined` when cleared.
 */
export function DateRangePicker({
  value,
  onChange,
  presets = datePresets(),
  title,
  description = "Selecione um período de data",
  trigger,
  children,
  disabled,
  clearable = true,
}: {
  value: DateRange | undefined;
  onChange: (range: DateRange | undefined) => void;
  presets?: DatePreset[];
  /** Drawer title on phones. */
  title: string;
  description?: string;
  /** The trigger element (a Button); `children` go inside it. */
  trigger: React.ReactElement;
  children: React.ReactNode;
  /** Days that can't be picked (e.g. the future). */
  disabled?: Matcher | Matcher[];
  clearable?: boolean;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const dateRange: DateRange = value ?? { from: undefined, to: undefined };

  const Wrapper = isMobile ? Drawer : Popover;
  const WrapperContent = isMobile ? DrawerContent : PopoverContent;
  const WrapperTrigger = isMobile ? DrawerTrigger : PopoverTrigger;

  const handleDateRangeChange = useCallback(
    (range: DateRange | undefined) => onChange(range?.from || range?.to ? range : undefined),
    [onChange]
  );

  useEffect(() => {
    const handleKeyDown = (e: Event) => {
      if (!open || !isKeyPress(e)) return;

      const preset = presets.find((preset) => preset.shortcut === e.key);
      if (preset) {
        const isSameRange = samePeriod(value, preset.from, preset.to);

        if (isSameRange && clearable) {
          handleDateRangeChange({ from: undefined, to: undefined });
        } else {
          handleDateRangeChange({ from: preset.from, to: preset.to });
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, presets, value, clearable, handleDateRangeChange]);

  const hasSelectedValues = Boolean(dateRange.from || dateRange.to);

  const handleCalendarSelect = (range: DateRange | undefined) => {
    if (range && range.from && !range.to) {
      handleDateRangeChange({ from: range.from, to: range.from });
    } else if (range || clearable) {
      handleDateRangeChange(range);
    }
  };

  return (
    <Wrapper open={open} onOpenChange={setOpen}>
      <WrapperTrigger render={trigger}>{children}</WrapperTrigger>
      <WrapperContent
        className={
          isMobile
            ? "flex flex-col p-0 gap-0 overflow-hidden max-h-screen"
            : "w-auto p-0"
        }
        // Placement is the popover's; the drawer would put them on a DOM node.
        {...(isMobile ? {} : { align: "start" as const, sideOffset: 8 })}
      >
        {isMobile ? (
          <>
            <DrawerHeader className="pb-2">
              <DrawerTitle>{title}</DrawerTitle>
              <DrawerDescription>{description}</DrawerDescription>
            </DrawerHeader>
            <div className="flex flex-col gap-3 overflow-auto pb-2">
              <PresetChips
                onSelect={handleDateRangeChange}
                selected={dateRange}
                presets={presets}
                clearable={clearable}
              />
              <Calendar
                mode="range"
                defaultMonth={dateRange.from}
                selected={dateRange}
                onSelect={handleCalendarSelect}
                numberOfMonths={1}
                locale={ptBR}
                disabled={disabled}
                // Bigger days to tap, the width of the phone.
                className="mx-auto bg-transparent [--cell-size:clamp(2.5rem,11.5vw,3rem)]"
              />
            </div>
            <footer className="flex items-center gap-2 border-t bg-muted/30 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-muted-foreground">Período</span>
                <span className="block truncate text-sm font-semibold">
                  {rangeSummary(dateRange) ?? "Nenhum período"}
                </span>
              </span>
              {clearable && (
                <Button variant="ghost" disabled={!hasSelectedValues} onClick={() => onChange(undefined)}>
                  Limpar
                </Button>
              )}
              <Button onClick={() => setOpen(false)}>Aplicar</Button>
            </footer>
          </>
        ) : (
          <div className="overflow-auto">
            <div className="flex flex-row justify-between">
              <DatePresets onSelect={handleDateRangeChange} selected={dateRange} presets={presets} />
              <Separator orientation="vertical" className="h-auto!" />
              <Calendar
                mode="range"
                defaultMonth={dateRange.from}
                selected={dateRange}
                onSelect={handleCalendarSelect}
                numberOfMonths={2}
                locale={ptBR}
                disabled={disabled}
                className="rounded-md"
                autoFocus
              />
            </div>
            <Separator />
            <CustomDateRange
              onSelect={handleDateRangeChange}
              selected={dateRange}
              hasSelectedValues={hasSelectedValues}
              clearable={clearable}
              disabled={disabled}
              onClear={() => onChange(undefined)}
              onApply={() => setOpen(false)}
            />
          </div>
        )}
      </WrapperContent>
    </Wrapper>
  );
}

