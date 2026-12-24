"use client";

import type { RowData } from "@tanstack/react-table";
import { useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react-sync";
import { Check, ChevronDown } from "lucide-react";
import { ptBR } from "date-fns/locale";
import type { DateRange } from "react-day-picker";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Spinner } from "@/components/ui/spinner";
import { Toggle } from "@/components/ui/toggle";
import { SearchInput } from "@/components/app/search-input";
import { cn } from "@/lib/utils";
import type { ColumnsConfig, DataTableInstance, FilterGroup, FilterOption } from "./types";
import { datePresets } from "./constants/date-preset";
import { rangeSummary, samePeriod } from "./date-range";
import { FacetCount, SEARCH_THRESHOLD, flattenOptions } from "./data-table-filter-parts";

/* The phone drawer's filter sections, built from the table's `columnsConfig`. */

export function Section({ title, children }: { title: string | null; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={title ? id : undefined} className="flex flex-col gap-2.5">
      {title && (
        <h3 id={id} className="text-sm font-medium">
          {title}
        </h3>
      )}
      {children}
    </section>
  );
}

function Options({ children, label }: { children: React.ReactNode; label?: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {children}
    </div>
  );
}

/** A choice: outlined, with a check and the tinted look of the desktop filters when on. */
function Option({
  pressed,
  onPressedChange,
  quiet = false,
  children,
}: {
  pressed: boolean;
  onPressedChange: () => void;
  /** No rows behind it (with the other filters as they are). */
  quiet?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Toggle
      variant="outline"
      size="lg"
      pressed={pressed}
      onPressedChange={onPressedChange}
      className={cn(
        "max-w-full rounded-full px-3 font-normal aria-pressed:border-primary/40 aria-pressed:bg-primary/5",
        quiet && !pressed && "text-muted-foreground"
      )}
    >
      {pressed && <Check className="text-primary" />}
      <span className="truncate">{children}</span>
    </Toggle>
  );
}

/** A filter of the table as a section: its options, or the period. */
export function FilterSection<TData extends RowData>({
  table,
  config,
}: {
  table: DataTableInstance<TData>;
  config: ColumnsConfig;
}) {
  const column = table.getColumn(config.key)!;
  const name = column.columnDef.meta?.name ?? config.title ?? config.key;
  const value = column.getFilterValue();

  if (config.type === "date-range") return <PeriodSection name={config.title ?? name} column={column} />;

  const multiple = config.type !== "select";
  const selected = new Set(
    value === undefined || value === null || value === ""
      ? []
      : (Array.isArray(value) ? value : [value]).map(String)
  );
  const toggle = (option: string) => {
    if (!multiple) {
      column.setFilterValue(selected.has(option) ? undefined : option);
      return;
    }
    const next = new Set(selected);
    if (next.has(option)) next.delete(option);
    else next.add(option);
    column.setFilterValue(next.size ? [...next] : undefined);
  };

  return (
    <Section title={name}>
      {config.loading ? (
        <Spinner className="size-4 text-muted-foreground" aria-label={`Carregando ${name.toLowerCase()}`} />
      ) : (
        <OptionList
          name={name}
          options={config.filterOptions}
          grouped={config.grouped}
          selected={selected}
          onToggle={toggle}
        />
      )}
    </Section>
  );
}

/** The options; a search over them when there are many. */
function OptionList({
  name,
  options,
  grouped,
  selected,
  onToggle,
}: {
  name: string;
  options?: FilterOption[] | FilterGroup[];
  grouped?: boolean;
  selected: Set<string>;
  onToggle: (value: string) => void;
}) {
  const [query, setQuery] = useState("");
  const all = flattenOptions(options, grouped);
  const normalize = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const matches = (option: FilterOption) => !query || normalize(option.label).includes(normalize(query));
  const groups: { group?: string; options: FilterOption[] }[] = grouped
    ? ((options as FilterGroup[] | undefined) ?? []).map((g) => ({ group: g.group, options: g.options ?? [] }))
    : [{ options: all }];
  const visible = groups
    .map((g) => ({ ...g, options: g.options.filter(matches) }))
    .filter((g) => g.options.length > 0);

  return (
    <div className="flex flex-col gap-2.5">
      {all.length >= SEARCH_THRESHOLD && (
        <SearchInput
          value={query}
          onValueChange={setQuery}
          placeholder={`Buscar ${name.toLowerCase()}…`}
          aria-label={`Buscar ${name.toLowerCase()}`}
          className="h-9"
        />
      )}
      {visible.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma opção encontrada.</p>}
      {visible.map((g, index) => (
        <div key={g.group ?? index} className="flex flex-col gap-1.5">
          {g.group && <p className="text-xs text-muted-foreground">{g.group}</p>}
          <Options label={g.group ?? name}>
            {g.options.map((option) => (
              <Option
                key={String(option.value)}
                pressed={selected.has(String(option.value))}
                onPressedChange={() => onToggle(String(option.value))}
                quiet={option.quantity === 0}
              >
                {option.label}
                {option.quantity !== undefined && (
                  // A space before it, so "Combo 2" with 5 never reads "Combo 25".
                  <>
                    {" "}
                    <FacetCount value={option.quantity} stale={option.quantityStale} className="ml-0.5" />
                  </>
                )}
              </Option>
            ))}
          </Options>
        </div>
      ))}
    </div>
  );
}

/** The period: the desktop's quick periods, and a calendar on demand. */
function PeriodSection<TData extends RowData>({
  name,
  column,
}: {
  name: string;
  column: NonNullable<ReturnType<DataTableInstance<TData>["getColumn"]>>;
}) {
  const range = column.getFilterValue() as DateRange | undefined;
  // Worked out now: a panel left open overnight still means today.
  const presets = datePresets();
  const preset = presets.find((p) => samePeriod(range, p.from, p.to));
  const custom = range && !preset ? rangeSummary(range) : null;
  const [calendar, setCalendar] = useState(false);
  const reduceMotion = useReducedMotion();
  const set = (next: DateRange | undefined) => column.setFilterValue(next?.from || next?.to ? next : undefined);

  return (
    <Section title={name}>
      <Options label="Períodos rápidos">
        {presets.map((p) => (
          <Option
            key={p.label}
            pressed={p.label === preset?.label}
            onPressedChange={() => set(p.label === preset?.label ? undefined : { from: p.from, to: p.to })}
          >
            {p.label}
          </Option>
        ))}
      </Options>
      <Button
        variant="outline"
        size="lg"
        className="justify-between font-normal"
        aria-expanded={calendar}
        onClick={() => setCalendar((open) => !open)}
      >
        <span className={cn(!custom && "text-muted-foreground")}>{custom ?? "Escolher datas"}</span>
        <ChevronDown className={cn("text-muted-foreground transition-transform", calendar && "rotate-180")} />
      </Button>
      <AnimatePresence initial={false}>
        {calendar && (
          <motion.div
            key="calendar"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.22, ease: [0.25, 0.1, 0.25, 1] }}
            className="overflow-hidden"
          >
            <Calendar
              mode="range"
              defaultMonth={range?.from}
              selected={range}
              onSelect={(next) => set(next?.from && !next.to ? { from: next.from, to: next.from } : next)}
              numberOfMonths={1}
              locale={ptBR}
              // The drawer's own background, and days as wide as the phone allows.
              className="mx-auto bg-transparent p-0 pt-1 [--cell-size:clamp(2.25rem,11vw,2.75rem)]"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </Section>
  );
}
