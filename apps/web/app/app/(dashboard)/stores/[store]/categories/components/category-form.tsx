"use client";

import { Controller, useForm, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupText,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { RequiresPreparationField } from "./requires-preparation-field";

const NAME_MAX = 120;
const DESC_MAX = 500;

const categorySchema = z.object({
  name: z.string().min(1, "O nome é obrigatório.").max(NAME_MAX, `No máximo ${NAME_MAX} caracteres.`),
  description: z.string().max(DESC_MAX, `No máximo ${DESC_MAX} caracteres.`).optional(),
  requiresPreparation: z.boolean(),
});

export type CategoryFormValues = z.infer<typeof categorySchema>;

const EMPTY_CATEGORY: CategoryFormValues = { name: "", description: "", requiresPreparation: true };

/**
 * The category form, for "Criar categoria" (empty) and "Editar categoria"
 * (`values`: the row's, kept in sync while the dialog shows it).
 */
export function useCategoryForm(values?: CategoryFormValues) {
  return useForm<CategoryFormValues>({
    resolver: zodResolver(categorySchema),
    defaultValues: EMPTY_CATEGORY,
    values,
  });
}

/** Name, description and whether it goes through the kitchen. */
export function CategoryFields({ form, disabled }: { form: UseFormReturn<CategoryFormValues>; disabled?: boolean }) {
  return (
    <FieldGroup>
      <Controller
        name="name"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={field.name}>Nome</FieldLabel>
            <Input
              {...field}
              id={field.name}
              disabled={disabled}
              autoComplete="off"
              maxLength={NAME_MAX}
              aria-invalid={fieldState.invalid}
              placeholder="Ex: Pastéis Selecionados"
            />
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />
      <Controller
        name="description"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={field.name}>Descrição</FieldLabel>
            <InputGroup>
              <InputGroupTextarea
                {...field}
                id={field.name}
                disabled={disabled}
                rows={5}
                className="min-h-24"
                maxLength={DESC_MAX}
                aria-invalid={fieldState.invalid}
                placeholder="Ingredientes, tamanho, observações…"
              />
              <InputGroupAddon align="block-end">
                <InputGroupText className="tabular-nums">
                  {field.value?.length ?? 0}/{DESC_MAX} caracteres
                </InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />
      <Controller
        name="requiresPreparation"
        control={form.control}
        render={({ field }) => (
          <RequiresPreparationField
            checked={field.value}
            onCheckedChange={field.onChange}
            disabled={disabled}
          />
        )}
      />
    </FieldGroup>
  );
}
