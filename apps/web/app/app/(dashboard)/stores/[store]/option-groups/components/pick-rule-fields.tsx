"use client";

import { Controller, type Control } from "react-hook-form";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import MoneyInput from "@/components/ui/money-input";
import { Switch } from "@/components/ui/switch";
import { ordinal, tiers, type Values } from "./option-group-form";

/** "Pode escolher a mesma opção mais de uma vez". */
export function AllowRepeatField({ control, busy }: { control: Control<Values>; busy: boolean }) {
  return (
    <Controller
      name="allowRepeat"
      control={control}
      render={({ field }) => (
        <Field orientation="horizontal" className="rounded-lg border p-3">
          <Switch
            id="group-allow-repeat"
            checked={field.value}
            onCheckedChange={field.onChange}
            disabled={busy}
          />
          <FieldContent>
            <FieldLabel htmlFor="group-allow-repeat">Pode escolher a mesma opção mais de uma vez</FieldLabel>
            <FieldDescription>
              Ex.: em &quot;Escolha 2 sabores&quot;, queijo duas vezes. O cliente usa − e + em cada opção.
            </FieldDescription>
          </FieldContent>
        </Field>
      )}
    />
  );
}

/** "Preço pela ordem da escolha": one price per pick up to the maximum. */
export function PickPricesField({
  control,
  maxChoices,
  busy,
}: {
  control: Control<Values>;
  maxChoices: number;
  busy: boolean;
}) {
  return (
    <Controller
      name="pickPrices"
      control={control}
      render={({ field }) => (
        <div className="flex flex-col gap-3 rounded-lg border p-3">
          <Field orientation="horizontal">
            <Switch
              id="group-pick-prices"
              checked={Boolean(field.value)}
              onCheckedChange={(checked) => field.onChange(checked ? tiers([], maxChoices) : null)}
              disabled={busy}
            />
            <FieldContent>
              <FieldLabel htmlFor="group-pick-prices">Preço pela ordem da escolha</FieldLabel>
              <FieldDescription>
                Ex.: o 1º recheio extra + R$ 3,00 e os outros + R$ 5,00, seja qual for a opção.
              </FieldDescription>
            </FieldContent>
          </Field>
          {field.value && (
            <ul className="grid gap-2 sm:grid-cols-2">
              {tiers(field.value, maxChoices).map((price, index, all) => (
                <li key={index} className="flex items-center justify-between gap-2">
                  <span className="text-sm">{ordinal(index)}</span>
                  <MoneyInput
                    className="h-8 w-28"
                    aria-label={`Preço da ${ordinal(index)}`}
                    placeholder="R$ 0,00"
                    value={price}
                    onChange={(next) =>
                      field.onChange(all.map((value, i) => (i === index ? (next ?? 0) : value)))
                    }
                    disabled={busy}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    />
  );
}
