"use client";

import { Controller, useForm, useWatch, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { PhotoField, type PhotoChange } from "@/components/app/photo-field";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupText,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import MoneyInput from "@/components/ui/money-input";

const NAME_MAX = 120;
const DESC_MAX = 500;

const addonSchema = z.object({
  name: z.string().min(1, "O nome é obrigatório.").max(NAME_MAX, `No máximo ${NAME_MAX} caracteres.`),
  description: z.string().max(DESC_MAX, `No máximo ${DESC_MAX} caracteres.`).optional(),
  // 0 is allowed, like the API: an option included in the price ("Orégano", mini flavors).
  price: z.number().min(0, "O preço não pode ser negativo."),
});

export type AddonFormValues = z.infer<typeof addonSchema>;

const EMPTY_ADDON: AddonFormValues = { name: "", description: "", price: 0 };

/** The add-on's values as the form edits them. */
export const addonFormValues = (addon: Addon): AddonFormValues => ({
  name: addon.name,
  description: addon.description ?? "",
  price: addon.price,
});

/**
 * The add-on form, for "Criar adicional" (empty) and "Editar adicional"
 * (`values`: the row's, kept in sync while the dialog shows it).
 */
export function useAddonForm(values?: AddonFormValues) {
  return useForm<AddonFormValues>({ resolver: zodResolver(addonSchema), defaultValues: EMPTY_ADDON, values });
}

/** The photo the dialog stages (saved after the add-on: `useSaveAddonPhoto`). */
type StagedPhoto = { currentUrl: string | null; value: PhotoChange; onChange: (value: PhotoChange) => void };

/** Photo (previewed with the name and price being typed), name, description and price. */
export function AddonFields({
  form,
  photo,
  disabled,
}: {
  form: UseFormReturn<AddonFormValues>;
  photo: StagedPhoto;
  disabled?: boolean;
}) {
  const [name, price] = useWatch({ control: form.control, name: ["name", "price"] });
  return (
    <FieldGroup>
      <Field>
        <FieldTitle>Foto</FieldTitle>
        <PhotoField
          currentUrl={photo.currentUrl}
          value={photo.value}
          onChange={photo.onChange}
          disabled={disabled}
          name={name}
          price={price}
          kind="option"
        />
        <FieldDescription>Opcional. Aparece ao lado da opção no cardápio e no PDV.</FieldDescription>
      </Field>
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
              placeholder="Ex: Extra Bacon"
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
                value={field.value ?? ""}
                disabled={disabled}
                rows={5}
                className="min-h-24"
                maxLength={DESC_MAX}
                aria-invalid={fieldState.invalid}
                placeholder="Ingredientes, tamanho, observações…"
              />
              <InputGroupAddon align="block-end">
                <InputGroupText className="tabular-nums">
                  {(field.value ?? "").length}/{DESC_MAX} caracteres
                </InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />
      <Controller
        name="price"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={field.name}>Preço</FieldLabel>
            <MoneyInput
              {...field}
              id={field.name}
              disabled={disabled}
              placeholder="R$ 10,00"
              aria-invalid={fieldState.invalid}
            />
            <FieldDescription>Preço unitário exibido no cardápio (em reais).</FieldDescription>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />
    </FieldGroup>
  );
}
