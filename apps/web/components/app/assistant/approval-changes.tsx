"use client";

import { ArrowRight } from "lucide-react";
import type { AssistantDayIntervals, AssistantStockEntry } from "@react-menu/contracts";
import { Badge } from "@/components/ui/badge";
import { intervalsText } from "@/lib/opening-hours";
import { formatCurrencyBRL } from "@/utils/string";
import { formatQuantity } from "@/utils/units";

/** "0 g → 1.000 g (+1.000 g)", or "(contado)" for a count. */
export function StockChange({ row }: { row: Omit<AssistantStockEntry, "ingredientId"> }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 tabular-nums">
      <span className="text-muted-foreground">{formatQuantity(row.before, row.unit)}</span>
      <ArrowRight className="size-3 text-muted-foreground" />
      <span className="font-medium">{formatQuantity(row.after, row.unit)}</span>
      <span className="text-muted-foreground">
        ({row.type === "adjustment" ? "contado" : `${row.type === "waste" ? "−" : "+"}${formatQuantity(row.quantity, row.unit)}`})
      </span>
    </span>
  );
}

export function PriceChange({ before, after }: { before: number; after: number }) {
  if (before === after) return <span className="tabular-nums">{formatCurrencyBRL(after)}</span>;
  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      <span className="text-muted-foreground line-through">{formatCurrencyBRL(before)}</span>
      <ArrowRight className="size-3 text-muted-foreground" />
      <span className="font-medium">{formatCurrencyBRL(after)}</span>
    </span>
  );
}

export function SaleChange({ before, after }: { before: boolean; after: boolean }) {
  const badge = (on: boolean) =>
    on ? (
      <Badge variant="outline" className="text-success">
        À venda
      </Badge>
    ) : (
      <Badge variant="secondary">Pausado</Badge>
    );
  if (before === after) return badge(after);
  return (
    <span className="inline-flex items-center gap-1">
      {badge(before)}
      <ArrowRight className="size-3 text-muted-foreground" />
      {badge(after)}
    </span>
  );
}

export function SwitchChange({ before, after }: { before: boolean; after: boolean }) {
  const badge = (on: boolean) =>
    on ? (
      <Badge variant="outline" className="text-success">
        Ligado
      </Badge>
    ) : (
      <Badge variant="secondary">Desligado</Badge>
    );
  return (
    <span className="inline-flex items-center gap-1">
      {badge(before)}
      <ArrowRight className="size-3 text-muted-foreground" />
      {badge(after)}
    </span>
  );
}

type Fields = { price: number; isAvailable: boolean; name?: string; description?: string | null };
type FieldRow = { id: string; name: string; before: Fields; after: Fields };

export const textChanged = (row: Omit<FieldRow, "id">) =>
  (row.after.name !== undefined && row.after.name !== row.before.name) ||
  (row.after.description !== undefined && row.after.description !== row.before.description);

/** Items or add-ons whose texts change: name and description before → after, with price and sale when they change too. */
export function FieldChanges({ rows }: { rows: FieldRow[] }) {
  return (
    <ul className="flex flex-col divide-y text-xs">
      {rows.map((row) => {
        const renamed = row.after.name !== undefined && row.after.name !== row.before.name;
        const described = row.after.description !== undefined && row.after.description !== row.before.description;
        const priced = row.before.price !== row.after.price;
        const sale = row.before.isAvailable !== row.after.isAvailable;
        return (
          <li key={row.id} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
            {renamed ? (
              <span className="flex flex-wrap items-center gap-1">
                <span className="text-muted-foreground line-through">{row.before.name}</span>
                <ArrowRight className="size-3 text-muted-foreground" />
                <span className="font-medium">{row.after.name}</span>
              </span>
            ) : (
              <span className="font-medium">{row.name}</span>
            )}
            {described && (
              <span className="flex flex-col gap-0.5">
                {row.before.description && <span className="text-muted-foreground line-through">{row.before.description}</span>}
                <span>{row.after.description ?? "(sem descrição)"}</span>
              </span>
            )}
            {(priced || sale) && (
              <span className="flex flex-wrap items-center gap-3">
                {priced && <PriceChange before={row.before.price} after={row.after.price} />}
                {sale && <SaleChange before={row.before.isAvailable} after={row.after.isAvailable} />}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A list before → after: what stays, what comes in (+) and what leaves (struck through). */
export function ListChange({ before, after, empty }: { before: string[]; after: string[]; empty: string }) {
  const removed = before.filter((name) => !after.includes(name));
  if (after.length === 0 && removed.length === 0) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {after.map((name) =>
        before.includes(name) ? (
          <Badge key={name} variant="outline">
            {name}
          </Badge>
        ) : (
          <Badge key={name} variant="outline" className="border-success/40 text-success">
            + {name}
          </Badge>
        )
      )}
      {removed.map((name) => (
        <Badge key={name} variant="outline" className="text-muted-foreground line-through">
          {name}
        </Badge>
      ))}
    </span>
  );
}

export const optionLabel = (option: { name: string; price: number }) =>
  option.price > 0 ? `${option.name} (${formatCurrencyBRL(option.price)})` : option.name;

/** A day's hours before → after ("Fechado", "O dia todo", "18:00 – 23:00"). */
export function HoursChange({ before, after }: { before: AssistantDayIntervals; after: AssistantDayIntervals }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      <span className="text-muted-foreground line-through">{intervalsText(before)}</span>
      <ArrowRight className="size-3 text-muted-foreground" />
      <span className="font-medium">{intervalsText(after)}</span>
    </span>
  );
}
