"use client";

import { useState, type ReactNode } from "react";
import type { DiscountType, ManualDiscountInput } from "@react-menu/contracts";
import { DiscountTypeToggle, DiscountValueInput, PICKED_TOGGLE } from "@/components/app/discounts/discount-value-input";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { discountValueLabel } from "@/lib/discounts";
import { cn } from "@/lib/utils";

const REASON_MAX = 120;

/** What the staff change by hand, as typed: a percent or R$, and a reason. */
export type Adjustment = {
  type: DiscountType;
  /** NaN while empty. */
  value: number;
  reason: string;
};

/** The form's state, started from what the ticket (or the order) has now on each opening. */
export function useAdjustment(open: boolean, initial: ManualDiscountInput | null) {
  const start = (): Adjustment => ({
    type: initial?.type ?? "percent",
    value: initial?.value ?? Number.NaN,
    reason: initial?.reason ?? "",
  });
  const [adjustment, setAdjustment] = useState<Adjustment>(start);
  const [openedWith, setOpenedWith] = useState(open);
  if (open !== openedWith) {
    setOpenedWith(open);
    if (open) setAdjustment(start());
  }
  const hasValue = Number.isFinite(adjustment.value) && adjustment.value > 0;
  const tooMuch = adjustment.type === "percent" && hasValue && adjustment.value > 100;
  /** What goes to the API (null: none). */
  const input: ManualDiscountInput | null = hasValue
    ? {
        type: adjustment.type,
        value: adjustment.value,
        ...(adjustment.reason.trim() && { reason: adjustment.reason.trim() }),
      }
    : null;
  return { adjustment, setAdjustment, hasValue, tooMuch, input };
}

/**
 * A value changed by hand (ADR 0029): "%" or "R$", quick values, the value,
 * a note under it (the attendant's limit) and the reason with quick chips.
 * The order's discount, a line's discount and the surcharge share it.
 */
export function AdjustmentFields({
  id,
  legend,
  value,
  onChange,
  quick,
  reasons,
  note,
  invalid,
  disabled,
  valueLabel,
}: {
  /** Prefix for the inputs' ids. */
  id: string;
  legend: string;
  value: Adjustment;
  onChange: (next: Adjustment) => void;
  quick: Record<DiscountType, number[]>;
  reasons: string[];
  note?: ReactNode;
  invalid?: boolean;
  disabled?: boolean;
  valueLabel: string;
}) {
  const { type, value: amount, reason } = value;
  const hasValue = Number.isFinite(amount) && amount > 0;
  return (
    <FieldSet>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <DiscountTypeToggle
        value={type}
        onChange={(next) => onChange({ ...value, type: next, value: Number.NaN })}
        disabled={disabled}
        label={`Tipo: ${legend.toLowerCase()}`}
      />
      {/* The value on its own line, the quick ones under it in even columns:
          side by side they pushed the field off a phone's screen. */}
      <div className="flex flex-col gap-2">
        <DiscountValueInput
          id={`${id}-value`}
          type={type}
          size="lg"
          value={amount}
          onChange={(next) => onChange({ ...value, value: next })}
          disabled={disabled}
          invalid={invalid}
          aria-label={valueLabel}
        />
        <ToggleGroup
          aria-label="Valores rápidos"
          variant="outline"
          className="grid w-full grid-cols-4"
          value={hasValue && quick[type].includes(amount) ? [String(amount)] : []}
          onValueChange={(next: string[]) => next[0] && onChange({ ...value, value: Number(next[0]) })}
          disabled={disabled}
        >
          {quick[type].map((option) => (
            <ToggleGroupItem
              key={option}
              value={String(option)}
              className={cn("w-full px-1 text-[0.8rem] tabular-nums", PICKED_TOGGLE)}
            >
              {discountValueLabel(type, option)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {note}
      <Field>
        <FieldLabel htmlFor={`${id}-reason`}>Motivo (opcional)</FieldLabel>
        <div className="flex flex-wrap gap-1.5">
          {reasons.map((option) => (
            <Button
              key={option}
              type="button"
              size="xs"
              variant={reason === option ? "default" : "outline"}
              className="rounded-full"
              aria-pressed={reason === option}
              onClick={() => onChange({ ...value, reason: reason === option ? "" : option })}
              disabled={disabled}
            >
              {option}
            </Button>
          ))}
        </div>
        <Input
          id={`${id}-reason`}
          value={reason}
          onChange={(event) => onChange({ ...value, reason: event.target.value })}
          maxLength={REASON_MAX}
          placeholder="Ou escreva o motivo"
          disabled={disabled}
        />
      </Field>
    </FieldSet>
  );
}
