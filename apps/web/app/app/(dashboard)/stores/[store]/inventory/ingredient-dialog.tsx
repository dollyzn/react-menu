"use client";

import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import type { Ingredient, IngredientUnit } from "@react-menu/contracts";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  useCreateIngredientMutation,
  useGetIngredientBadgeQuery,
  useUpdateIngredientMutation,
} from "@/redux/features/inventory/inventoryApi";
import useDebouncedEffect from "@/hooks/use-debounced-effect";
import { unitLabels } from "@/utils/units";
import { IngredientBadgeEditor, type BadgePicks } from "./ingredient-badge-editor";
import { useLastValue } from "@/hooks/use-last-value";

const NAME_MAX = 120;
const QUANTITY_MAX = 1_000_000;
const UNITS = Object.keys(unitLabels) as [IngredientUnit, ...IngredientUnit[]];

/** A quantity typed with a comma ("2,5"); empty is zero. */
const toQuantity = (text: string) => (text.trim() === "" ? 0 : Number(text.replace(",", ".")));
const quantity = z
  .string()
  .refine((text) => Number.isFinite(toQuantity(text)) && toQuantity(text) >= 0, "Use um número, como 2,5.")
  .refine((text) => toQuantity(text) <= QUANTITY_MAX, "Valor alto demais.");

const ingredientSchema = z.object({
  name: z.string().trim().min(1, "Dê um nome ao ingrediente.").max(NAME_MAX, `No máximo ${NAME_MAX} caracteres.`),
  unit: z.enum(UNITS),
  stock: quantity,
  minStock: quantity,
});
type IngredientValues = z.infer<typeof ingredientSchema>;

interface IngredientDialogProps {
  storeId: string;
  open: boolean;
  /** Present when editing. */
  ingredient?: Ingredient | null;
  onOpenChange: (open: boolean) => void;
}

export function IngredientDialog({ storeId, open, ingredient, onOpenChange }: IngredientDialogProps) {
  // The form stays (with what it showed) until the dialog has animated closed.
  const shown = useLastValue(ingredient, () => open);
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} onOpenChangeComplete={(next) => !next && setPresent(false)}>
      <DialogContent className="sm:max-w-lg">
        {present && (
          <IngredientForm key={shown?.id ?? "new"} storeId={storeId} ingredient={shown} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Why the unit can't change: the stock and the recipes are in it (the API
 * refuses too, 409 `E_UNIT_IN_USE`). Null when it can.
 */
function unitLock(ingredient: Ingredient | null | undefined) {
  if (!ingredient) return null;
  const recipes = ingredient.recipeCount ?? 0;
  const parts = [
    ingredient.stockQuantity !== 0 ? "o estoque" : ingredient.hasHistory ? "o histórico" : null,
    recipes > 0 ? (recipes === 1 ? "uma receita" : `${recipes} receitas`) : null,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return `A unidade não muda: ${parts.join(" e ")} já estão em ${ingredient.unit}. Para outra unidade, cadastre um ingrediente novo.`;
}

function IngredientForm({
  storeId,
  ingredient,
  onDone,
}: {
  storeId: string;
  ingredient?: Ingredient | null;
  onDone: () => void;
}) {
  const [create, { isLoading: creating }] = useCreateIngredientMutation();
  const [update, { isLoading: updating }] = useUpdateIngredientMutation();
  const form = useForm<IngredientValues>({
    resolver: zodResolver(ingredientSchema),
    defaultValues: {
      name: ingredient?.name ?? "",
      unit: ingredient?.unit ?? "g",
      stock: "",
      minStock: ingredient ? String(ingredient.minStock).replace(".", ",") : "",
    },
  });
  const [name, unit] = useWatch({ control: form.control, name: ["name", "unit"] });
  const [picks, setPicks] = useState<BadgePicks>({
    icon: ingredient?.icon ?? null,
    iconColor: ingredient?.iconColor ?? null,
    iconLabel: ingredient?.iconLabel ?? null,
  });
  const locked = unitLock(ingredient);
  // The automatic badge follows the name: asked once typing pauses.
  const [previewName, setPreviewName] = useState(name.trim());
  useDebouncedEffect(() => setPreviewName(name.trim()), [name], 300);
  // currentData: never the previous name's badge while (or if) the new one loads.
  const { currentData: autoBadge } = useGetIngredientBadgeQuery({ storeId, name: previewName }, { skip: !previewName });

  const submit = async (values: IngredientValues) => {
    const data = { name: values.name, unit: values.unit, ...picks, minStock: toQuantity(values.minStock) };
    if (ingredient) {
      await update({ storeId, id: ingredient.id, data }).unwrap();
      toast.success("Ingrediente atualizado");
    } else {
      const stockQuantity = toQuantity(values.stock);
      await create({ storeId, data: { ...data, stockQuantity: stockQuantity || undefined } }).unwrap();
      toast.success("Ingrediente criado");
    }
    onDone();
  };

  const quantityField = (fieldName: "stock" | "minStock", label: string, hint?: string) => (
    <Controller
      name={fieldName}
      control={form.control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={`ingredient-${fieldName}`}>
            {label} ({unit})
          </FieldLabel>
          <Input {...field} id={`ingredient-${fieldName}`} inputMode="decimal" placeholder="0" aria-invalid={fieldState.invalid} />
          {hint && <FieldDescription>{hint}</FieldDescription>}
          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
        </Field>
      )}
    />
  );

  return (
    <form onSubmit={form.handleSubmit(submit)}>
      <DialogHeader>
        <DialogTitle>{ingredient ? "Editar ingrediente" : "Novo ingrediente"}</DialogTitle>
        <DialogDescription>Use a mesma unidade das receitas (ex.: gramas para recheios).</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <FieldGroup>
          <Controller
            name="name"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="ingredient-name">Nome</FieldLabel>
                <Input
                  {...field}
                  id="ingredient-name"
                  maxLength={NAME_MAX}
                  autoComplete="off"
                  aria-invalid={fieldState.invalid}
                  placeholder="Ex.: Carne moída"
                />
                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
              </Field>
            )}
          />
          <Controller
            name="unit"
            control={form.control}
            render={({ field }) => (
              <Field data-disabled={Boolean(locked)}>
                <FieldLabel htmlFor="ingredient-unit">Unidade</FieldLabel>
                <NativeSelect {...field} id="ingredient-unit" disabled={Boolean(locked)}>
                  {UNITS.map((value) => (
                    <NativeSelectOption key={value} value={value}>
                      {unitLabels[value]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                {locked && <FieldDescription>{locked}</FieldDescription>}
              </Field>
            )}
          />
          {!ingredient && quantityField("stock", "Estoque inicial")}
          <FieldSet>
            <FieldLegend variant="label">Ícone na cozinha</FieldLegend>
            <FieldDescription>Ajuda a cozinha a reconhecer o recheio de relance.</FieldDescription>
            <IngredientBadgeEditor name={name} auto={previewName ? (autoBadge ?? null) : null} value={picks} onChange={setPicks} />
          </FieldSet>
          {quantityField("minStock", "Estoque mínimo", "Abaixo disso o ingrediente aparece como “acabando”.")}
        </FieldGroup>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" loading={creating || updating}>
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}
