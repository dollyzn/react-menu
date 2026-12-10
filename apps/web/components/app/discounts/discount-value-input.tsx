"use client";

import { useState } from "react";
import { BadgeDollarSign, Percent } from "lucide-react";
import type { DiscountType } from "@react-menu/contracts";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import MoneyInput from "@/components/ui/money-input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/** The chosen side stands out (the toggle's own pressed shade is too faint here). */
const PICKED =
  "flex-1 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary";

/** "%" or "R$": how a discount is counted. */
export function DiscountTypeToggle({
  value,
  onChange,
  disabled,
  label = "Tipo de desconto",
  className,
}: {
  value: DiscountType;
  onChange: (type: DiscountType) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      variant="outline"
      value={[value]}
      onValueChange={(next: string[]) => next[0] && onChange(next[0] as DiscountType)}
      disabled={disabled}
      className={cn("w-full", className)}
    >
      <ToggleGroupItem value="percent" className={PICKED}>
        <Percent /> Porcentagem
      </ToggleGroupItem>
      <ToggleGroupItem value="amount" className={PICKED}>
        <BadgeDollarSign /> Valor em R$
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

const parsePercent = (text: string) => (text === "" || text === "," ? Number.NaN : Number(text.replace(",", ".")));

/** A percentage typed with a comma ("12,5"); NaN while empty, for the form to refuse. */
export function PercentInput({
  id,
  value,
  onChange,
  onBlur,
  disabled,
  invalid,
  className,
  placeholder = "10",
  "aria-label": ariaLabel,
}: {
  "aria-label"?: string;
  id?: string;
  value: number;
  onChange: (value: number) => void;
  onBlur?: () => void;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  placeholder?: string;
}) {
  // The text as typed ("12," on the way to "12,5"), while it still means `value`.
  const [typed, setTyped] = useState<string | null>(null);
  const shown = Number.isFinite(value) ? String(value).replace(".", ",") : "";
  const text = typed !== null && parsePercent(typed) === value ? typed : shown;
  return (
    <InputGroup className={className}>
      <InputGroupInput
        id={id}
        inputMode="decimal"
        placeholder={placeholder}
        value={text}
        onChange={(event) => {
          // Digits and one comma, up to two decimals (as the API keeps it).
          const match = event.target.value.replace(".", ",").replace(/[^\d,]/g, "").match(/^\d*(,\d{0,2})?/);
          const next = match?.[0] ?? "";
          setTyped(next);
          onChange(parsePercent(next));
        }}
        onBlur={onBlur}
        disabled={disabled}
        aria-invalid={invalid}
        aria-label={ariaLabel}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupText>%</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  );
}

/** The discount's value, as a percentage or in R$ by `type`. */
export function DiscountValueInput({
  type,
  ...props
}: {
  type: DiscountType;
  "aria-label"?: string;
  id?: string;
  value: number;
  onChange: (value: number) => void;
  onBlur?: () => void;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
}) {
  if (type === "percent") return <PercentInput {...props} />;
  const { invalid, value, ...rest } = props;
  return <MoneyInput {...rest} value={Number.isFinite(value) ? value : 0} aria-invalid={invalid} />;
}
