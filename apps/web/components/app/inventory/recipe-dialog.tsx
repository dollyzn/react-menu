"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { Ingredient } from "@react-menu/contracts";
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
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { storeListPrefetchArg } from "@/redux/api/listQueryParams";
import { useGetIngredientsQuery, useGetRecipeQuery, useUpdateRecipeMutation } from "@/redux/features/inventory/inventoryApi";
import type { RecipeOwner } from "@/redux/features/inventory/inventoryTags";

/** A decimal typed with a comma ("2,5"); NaN while it isn't one. */
const decimal = (text: string) => (text.trim() === "" ? Number.NaN : Number(text.replace(",", ".")));

const recipeSchema = z.object({
  lines: z.array(
    z.object({
      ingredientId: z.string().min(1, "Escolha o ingrediente."),
      quantity: z
        .string()
        .refine((text) => decimal(text) > 0, "Informe quanto vai.")
        // Stock keeps three decimals: less would be saved as nothing.
        .refine((text) => !(decimal(text) > 0) || decimal(text) >= 0.001, "O mínimo é 0,001."),
    })
  ),
});
type RecipeValues = z.infer<typeof recipeSchema>;

type Owner = RecipeOwner & { name: string };

/**
 * What one unit of an item or add-on takes from the stock (each ingredient
 * once): the kitchen sees the batch's total and orders take it from the stock.
 */
export function RecipeDialog({
  owner,
  open,
  onOpenChange,
}: {
  owner: Owner;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // The form stays mounted until the dialog has animated closed.
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  const shown = owner;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} onOpenChangeComplete={(next) => !next && setPresent(false)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Receita · {shown.name}</DialogTitle>
          <DialogDescription>
            Quanto de cada ingrediente vai em uma unidade. A cozinha vê o total do lote e o estoque é descontado por
            pedido.
          </DialogDescription>
        </DialogHeader>
        {present && <RecipeLoader owner={shown} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RecipeLoader({ owner, onDone }: { owner: Owner; onDone: () => void }) {
  const { store: storeId } = useParams<{ store: string }>();
  const { data: ingredientsRes, isLoading: loadingIngredients } = useGetIngredientsQuery(storeListPrefetchArg(storeId));
  // Read again on every opening and waited for: the form copies it once, so a
  // cached recipe from before the last save would be saved back over it.
  const { data: recipe, isFetching: loadingRecipe } = useGetRecipeQuery(
    { storeId, owner },
    { refetchOnMountOrArgChange: true },
  );

  if (loadingIngredients || loadingRecipe) return <Skeleton className="m-4 h-40" />;
  const ingredients = ingredientsRes?.data ?? [];
  if (ingredients.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">Cadastre ingredientes na tela de Estoque primeiro.</p>;
  }
  return <RecipeForm storeId={storeId} owner={owner} ingredients={ingredients} recipe={recipe ?? []} onDone={onDone} />;
}

function RecipeForm({
  storeId,
  owner,
  ingredients,
  recipe,
  onDone,
}: {
  storeId: string;
  owner: Owner;
  ingredients: Ingredient[];
  recipe: Ingredient[];
  onDone: () => void;
}) {
  const [save, { isLoading: saving }] = useUpdateRecipeMutation();
  const form = useForm<RecipeValues>({
    resolver: zodResolver(recipeSchema),
    defaultValues: {
      lines: recipe.map((row) => ({ ingredientId: String(row.id), quantity: String(row.quantity ?? "").replace(".", ",") })),
    },
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "lines" });
  const lines = useWatch({ control: form.control, name: "lines" });

  const submit = async (values: RecipeValues) => {
    await save({
      storeId,
      owner,
      ingredients: values.lines.map((line) => ({ ingredientId: Number(line.ingredientId), quantity: decimal(line.quantity) })),
    }).unwrap();
    toast.success("Receita salva");
    onDone();
  };

  return (
    <form onSubmit={form.handleSubmit(submit)}>
      <DialogBody className="flex flex-col gap-4">
        <ul className="flex flex-col gap-2">
          {fields.map((field, index) => {
            const chosen = lines?.[index]?.ingredientId;
            const unit = ingredients.find((ingredient) => String(ingredient.id) === chosen)?.unit;
            // Each ingredient once: the ones on other lines aren't offered here.
            const taken = new Set(lines?.flatMap((line, other) => (other !== index && line.ingredientId ? [line.ingredientId] : [])));
            return (
              <li key={field.id} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <Controller
                    name={`lines.${index}.ingredientId`}
                    control={form.control}
                    render={({ field: select, fieldState }) => (
                      <NativeSelect
                        {...select}
                        aria-label={`Ingrediente ${index + 1}`}
                        aria-invalid={fieldState.invalid}
                        className="flex-1"
                      >
                        <NativeSelectOption value="">Escolha…</NativeSelectOption>
                        {ingredients
                          .filter((ingredient) => !taken.has(String(ingredient.id)))
                          .map((ingredient) => (
                            <NativeSelectOption key={ingredient.id} value={String(ingredient.id)}>
                              {ingredient.name}
                            </NativeSelectOption>
                          ))}
                      </NativeSelect>
                    )}
                  />
                  <Controller
                    name={`lines.${index}.quantity`}
                    control={form.control}
                    render={({ field: input, fieldState }) => (
                      <Input
                        {...input}
                        aria-label={`Quantidade do ingrediente ${index + 1}`}
                        aria-invalid={fieldState.invalid}
                        inputMode="decimal"
                        className="w-24"
                        placeholder="0"
                      />
                    )}
                  />
                  <span className="w-8 text-sm text-muted-foreground">{unit}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remover ingrediente ${index + 1}`}
                    onClick={() => remove(index)}
                  >
                    <Trash2 />
                  </Button>
                </div>
                <FieldError
                  errors={[
                    form.formState.errors.lines?.[index]?.ingredientId,
                    form.formState.errors.lines?.[index]?.quantity,
                  ]}
                />
              </li>
            );
          })}
        </ul>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          disabled={fields.length >= ingredients.length}
          onClick={() => append({ ingredientId: "", quantity: "" })}
        >
          <Plus /> Adicionar ingrediente
        </Button>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" loading={saving}>
          Salvar receita
        </Button>
      </DialogFooter>
    </form>
  );
}
