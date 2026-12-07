"use client";

import { Controller, useForm, useWatch, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useGetAddonsByStoreIdQuery } from "@/redux/features/addon/addonApi";
import { useGetCategoriesByStoreIdQuery } from "@/redux/features/category/categoryApi";
import { useGetOptionGroupsQuery } from "@/redux/features/option-group/optionGroupApi";
import { storeListPrefetchArg } from "@/redux/api/listQueryParams";
import { PhotoField, type PhotoChange } from "@/components/app/photo-field";
import MultiCombobox from "@/components/app/multi-combobox";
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { groupRule } from "../../option-groups/components/option-group-dialog";

const NAME_MAX = 120;
const DESC_MAX = 500;

const itemSchema = z.object({
  name: z.string().min(1, "O nome é obrigatório.").max(NAME_MAX, `No máximo ${NAME_MAX} caracteres.`),
  description: z.string().max(DESC_MAX, `No máximo ${DESC_MAX} caracteres.`).optional(),
  price: z.number().min(0.01, "O preço é obrigatório e deve ser maior que zero."),
  categoryId: z.string().min(1, "A categoria é obrigatória"),
  addonIds: z.array(z.string()).optional(),
  optionGroupIds: z.array(z.string()).optional(),
});

export type ItemFormValues = z.infer<typeof itemSchema>;

const EMPTY_ITEM: ItemFormValues = {
  name: "",
  description: "",
  price: 0,
  categoryId: "",
  addonIds: [],
  optionGroupIds: [],
};

/** The item's values as the form edits them (its add-ons come from their own query). */
export const itemFormValues = (item: Item, addonIds: string[]): ItemFormValues => ({
  name: item.name,
  description: item.description ?? "",
  price: item.price,
  categoryId: item.categoryId != null ? String(item.categoryId) : "",
  addonIds,
  optionGroupIds: item.optionGroups?.map((group) => group.id) ?? [],
});

/** What the API takes: the category id as a number. */
export const itemPayload = ({ categoryId, ...data }: ItemFormValues) => ({
  categoryId: Number(categoryId),
  data,
});

/**
 * The item form, for "Criar item" (empty) and "Editar item" (`values`: the
 * row's, kept in sync while the dialog shows it).
 */
export function useItemForm(values?: ItemFormValues) {
  return useForm<ItemFormValues>({ resolver: zodResolver(itemSchema), defaultValues: EMPTY_ITEM, values });
}

/** The photo the dialog stages (saved after the item: `useSaveItemPhoto`). */
type StagedPhoto = { currentUrl: string | null; value: PhotoChange; onChange: (value: PhotoChange) => void };

/**
 * Photo (previewed as the menu shows it), name, description, category,
 * add-ons, choice groups and price. Reads the store's categories, add-ons
 * and groups itself (the groups only while `open`).
 */
export function ItemFields({
  form,
  storeId,
  open,
  photo,
  disabled,
}: {
  form: UseFormReturn<ItemFormValues>;
  storeId: string;
  open: boolean;
  photo: StagedPhoto;
  disabled?: boolean;
}) {
  const { data: categoriesRes } = useGetCategoriesByStoreIdQuery(storeListPrefetchArg(storeId));
  const { data: addonsRes } = useGetAddonsByStoreIdQuery(storeListPrefetchArg(storeId));
  const { data: groupsRes } = useGetOptionGroupsQuery(storeListPrefetchArg(storeId), { skip: !open });
  const categories = categoriesRes?.data ?? [];
  const addons = addonsRes?.data ?? [];
  const optionGroups = groupsRes?.data ?? [];
  const [name, price] = useWatch({ control: form.control, name: ["name", "price"] });

  return (
    <FieldGroup>
      <Field>
        <FieldTitle>
          Foto <span className="font-normal text-muted-foreground">(opcional)</span>
        </FieldTitle>
        <PhotoField
          currentUrl={photo.currentUrl}
          value={photo.value}
          onChange={photo.onChange}
          disabled={disabled}
          name={name}
          price={price}
        />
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
              placeholder="Ex: Pastel de Queijo"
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
            <FieldDescription>Opcional.</FieldDescription>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />

      <Controller
        name="categoryId"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={field.name}>Categoria</FieldLabel>
            <Select
              // Lets the trigger show the category name, not its id.
              items={categories.map((category) => ({ value: String(category.id), label: category.name }))}
              value={field.value}
              onValueChange={field.onChange}
              disabled={disabled}
            >
              <SelectTrigger id={field.name} aria-invalid={fieldState.invalid}>
                <SelectValue placeholder="Selecione uma categoria" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {categories.map((category) => (
                    <SelectItem key={category.id} value={String(category.id)}>
                      {category.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>O item ficará agrupado nesta categoria no menu.</FieldDescription>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />

      <Controller
        name="addonIds"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={field.name}>Adicionais</FieldLabel>
            <MultiCombobox
              id={field.name}
              items={addons}
              value={field.value ?? []}
              onChange={field.onChange}
              getValue={(addon) => addon.id}
              getLabel={(addon) => addon.name}
              disabled={disabled}
              invalid={fieldState.invalid}
              placeholder="Selecione os adicionais"
              emptyMessage="Nenhum adicional encontrado"
            />
            <FieldDescription>
              Opcional. Complementos vendidos junto com este item (busca e múltipla seleção).
            </FieldDescription>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />

      <Controller
        name="optionGroupIds"
        control={form.control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={field.name}>Grupos de escolha</FieldLabel>
            <MultiCombobox
              id={field.name}
              items={optionGroups}
              value={field.value ?? []}
              onChange={field.onChange}
              getValue={(group) => group.id}
              getLabel={(group) => `${group.name} (${groupRule(group).toLowerCase()})`}
              disabled={disabled}
              invalid={fieldState.invalid}
              placeholder="Selecione os grupos"
              emptyMessage="Nenhum grupo. Crie em Grupos de escolha."
            />
            <FieldDescription>Escolhas que o cliente faz ao pedir este item (ex.: o queijo).</FieldDescription>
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
