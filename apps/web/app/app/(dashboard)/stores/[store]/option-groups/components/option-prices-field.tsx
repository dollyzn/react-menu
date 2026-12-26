"use client";

import { useState } from "react";
import { Controller, type Control } from "react-hook-form";
import { Undo2 } from "lucide-react";
import type { Addon, OptionGroup } from "@react-menu/contracts";
import MultiCombobox from "@/components/app/multi-combobox";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import MoneyInput from "@/components/ui/money-input";
import { formatCurrencyBRL } from "@/utils/string";
import type { Values } from "./option-group-form";

/** "Opções": the add-ons of the group and what each costs in it. */
export function OptionPricesField({
  control,
  addons,
  group,
  byPick,
  busy,
}: {
  control: Control<Values>;
  addons: Addon[];
  group: OptionGroup | null;
  /** The group prices by pick order: each option's price doesn't count. */
  byPick: boolean;
  busy: boolean;
}) {
  const [samePrice, setSamePrice] = useState<number | undefined>(undefined);
  const addonById = new Map(addons.map((addon) => [addon.id, addon]));
  return (
    <Controller
      name="options"
      control={control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor="group-options">Opções</FieldLabel>
          <MultiCombobox
            id="group-options"
            items={addons}
            value={field.value.map((option) => option.addonId)}
            // Options kept keep their price; new ones start at the add-on's.
            onChange={(ids: string[]) =>
              field.onChange(
                ids.map(
                  (addonId) =>
                    field.value.find((option) => option.addonId === addonId) ?? { addonId, price: null }
                )
              )
            }
            getValue={(addon) => addon.id}
            getLabel={(addon) => addon.name}
            disabled={busy}
            invalid={fieldState.invalid}
            placeholder="Selecione os adicionais que viram opções"
            emptyMessage="Nenhum adicional encontrado"
          />
          <FieldDescription>
            As opções são adicionais da loja (com receita e estoque). O preço pode ser outro neste grupo: o
            mesmo &quot;Carne&quot; sai a R$ 0 em &quot;Troque o recheio&quot; e a R$ 4 em &quot;Recheio
            extra&quot;. Vazio, vale o preço do adicional.
          </FieldDescription>
          {field.value.length > 0 && byPick && (
            <p className="rounded-lg border bg-muted/40 p-2 text-xs text-muted-foreground">
              Preço pela ordem da escolha (abaixo): o preço de cada opção não vale neste grupo.
            </p>
          )}
          {field.value.length > 0 && !byPick && (
            <div className="flex flex-col rounded-lg border">
              <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 p-2">
                <span className="flex-1 text-xs font-medium text-muted-foreground">Mesmo preço para todas</span>
                <MoneyInput
                  className="h-8 w-28"
                  aria-label="Preço para todas as opções"
                  placeholder="R$ 0,00"
                  value={samePrice}
                  onChange={setSamePrice}
                  disabled={busy}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || samePrice === undefined}
                  onClick={() =>
                    field.onChange(field.value.map((option) => ({ ...option, price: samePrice ?? null })))
                  }
                >
                  Aplicar
                </Button>
              </div>
              <ul className="divide-y">
                {field.value.map((option, index) => {
                  // The group's own copy covers the add-ons list still loading.
                  const addon =
                    addonById.get(option.addonId) ??
                    group?.options?.find((saved) => saved.id === option.addonId);
                  const name = addon?.name ?? "";
                  const ownPrice = addon?.price ?? 0;
                  const setPrice = (price: number | null) =>
                    field.onChange(field.value.map((o, i) => (i === index ? { ...o, price } : o)));
                  return (
                    <li key={option.addonId} className="flex items-center gap-2 p-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {option.price === null
                            ? "Preço do adicional"
                            : `No adicional: ${formatCurrencyBRL(ownPrice)}`}
                        </span>
                      </span>
                      <MoneyInput
                        className="h-8 w-28"
                        aria-label={`Preço de ${name} neste grupo`}
                        placeholder={formatCurrencyBRL(ownPrice)}
                        value={option.price ?? undefined}
                        onChange={setPrice}
                        disabled={busy}
                      />
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Usar o preço do adicional em ${name}`}
                        className={option.price === null ? "invisible" : undefined}
                        disabled={busy || option.price === null}
                        onClick={() => setPrice(null)}
                      >
                        <Undo2 />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
        </Field>
      )}
    />
  );
}
