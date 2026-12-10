"use client";

import { useMemo } from "react";
import { Controller, useForm, useWatch, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowRight, Clock } from "lucide-react";
import type { Promotion, PromotionInput } from "@react-menu/contracts";
import MultiCombobox from "@/components/app/multi-combobox";
import { DiscountTypeToggle, DiscountValueInput } from "@/components/app/discounts/discount-value-input";
import { ValidityField } from "@/components/app/discounts/validity-field";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { WeekdayPicker } from "@/components/app/discounts/weekday-picker";
import { formatCurrencyBRL } from "@/utils/string";

const NAME_MAX = 80;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora inválida.");

const promotionSchema = z
  .object({
    name: z.string().trim().min(2, "Dê um nome à promoção (2 letras ou mais).").max(NAME_MAX, `No máximo ${NAME_MAX} caracteres.`),
    discountType: z.enum(["percent", "amount"]),
    value: z.number({ error: "Informe o desconto." }).refine(Number.isFinite, "Informe o desconto."),
    /** Empty: none picked (refused); all seven: every day. */
    weekdays: z.array(z.number().int().min(0).max(6)).min(1, "Escolha pelo menos um dia."),
    allDay: z.boolean(),
    startTime: time,
    endTime: time,
    startsOn: z.string().nullable(),
    endsOn: z.string().nullable(),
    itemIds: z.array(z.string()),
    categoryIds: z.array(z.number()),
  })
  .superRefine((values, ctx) => {
    if (values.value <= 0) ctx.addIssue({ code: "custom", path: ["value"], message: "O desconto precisa ser maior que zero." });
    if (values.discountType === "percent" && values.value > 100)
      ctx.addIssue({ code: "custom", path: ["value"], message: "A porcentagem vai até 100%." });
    if (!values.allDay && values.startTime === values.endTime)
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "O fim precisa ser diferente do início." });
    if (!values.itemIds.length && !values.categoryIds.length)
      ctx.addIssue({ code: "custom", path: ["itemIds"], message: "Escolha itens ou categorias." });
  });

export type PromotionFormValues = z.infer<typeof promotionSchema>;

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

const EMPTY_PROMOTION: PromotionFormValues = {
  name: "",
  discountType: "percent",
  value: 10,
  weekdays: EVERY_DAY,
  allDay: true,
  startTime: "11:00",
  endTime: "14:00",
  startsOn: null,
  endsOn: null,
  itemIds: [],
  categoryIds: [],
};

/** A saved promotion as the form edits it. */
export function promotionValues(promotion: Promotion): PromotionFormValues {
  return {
    name: promotion.name,
    discountType: promotion.discountType,
    value: promotion.value,
    weekdays: promotion.weekdays ?? EVERY_DAY,
    allDay: !promotion.startTime,
    startTime: promotion.startTime ?? EMPTY_PROMOTION.startTime,
    endTime: promotion.endTime ?? EMPTY_PROMOTION.endTime,
    startsOn: promotion.startsOn,
    endsOn: promotion.endsOn,
    itemIds: promotion.items.map((item) => item.id),
    categoryIds: promotion.categories.map((category) => category.id),
  };
}

/** What the API takes: every day is `null`, all day is no times. */
export function promotionInput(values: PromotionFormValues): PromotionInput {
  return {
    name: values.name.trim(),
    discountType: values.discountType,
    value: values.value,
    weekdays: values.weekdays.length === 7 ? null : [...values.weekdays].sort((a, b) => a - b),
    startTime: values.allDay ? null : values.startTime,
    endTime: values.allDay ? null : values.endTime,
    startsOn: values.startsOn,
    endsOn: values.endsOn,
    itemIds: values.itemIds,
    categoryIds: values.categoryIds,
  };
}

/** "Criar promoção" (empty) and "Editar promoção" (`values`: the row's). */
export function usePromotionForm(values?: PromotionFormValues) {
  return useForm<PromotionFormValues>({
    resolver: zodResolver(promotionSchema),
    defaultValues: EMPTY_PROMOTION,
    values,
  });
}

/** The price an item gets, in cents like the API (`#discounts/promotions`). */
function promotedPrice(price: number, type: PromotionFormValues["discountType"], value: number) {
  if (!Number.isFinite(value) || value <= 0) return price;
  const cents = Math.round(price * 100);
  const off = type === "percent" ? Math.round((cents * value) / 100) : Math.round(value * 100);
  return Math.max(0, cents - off) / 100;
}

const QUARTER_HOURS = Array.from({ length: 96 }, (_, i) => {
  const minutes = i * 15;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
});

function TimeSelect({
  id,
  value,
  label,
  invalid,
  disabled,
  onChange,
}: {
  id: string;
  value: string;
  label: string;
  invalid?: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const times = QUARTER_HOURS.includes(value) ? QUARTER_HOURS : [...QUARTER_HOURS, value].sort();
  const items = times.map((time) => ({ value: time, label: time }));
  return (
    <Select items={items} value={value} onValueChange={(next) => next && onChange(next as string)} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label} aria-invalid={invalid} className="w-28 tabular-nums">
        <SelectValue />
      </SelectTrigger>
      {/* Below the trigger: aligned over it, the list opened scrolled off the dialog's top. */}
      <SelectContent alignItemWithTrigger={false} className="max-h-64">
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value} className="tabular-nums">
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * A promotion: its name on the menu, the discount, what it covers and when
 * it runs. The preview shows the menu price of the items it covers.
 */
export function PromotionFields({
  form,
  items,
  categories,
  disabled,
}: {
  form: UseFormReturn<PromotionFormValues>;
  items: Item[];
  categories: Category[];
  disabled?: boolean;
}) {
  const { control } = form;
  const [type, value, itemIds, categoryIds, allDay, endsOn] = useWatch({
    control,
    name: ["discountType", "value", "itemIds", "categoryIds", "allDay", "endsOn"],
  });

  // The items it covers: those named and those of the categories picked.
  const covered = useMemo(
    () =>
      items.filter((item) => itemIds.includes(item.id) || categoryIds.includes(item.categoryId)),
    [items, itemIds, categoryIds]
  );

  return (
    <FieldGroup>
      <Controller
        name="name"
        control={control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor="promotion-name">Nome</FieldLabel>
            <Input
              {...field}
              id="promotion-name"
              placeholder="Ex.: Happy hour do pastel"
              autoComplete="off"
              maxLength={NAME_MAX}
              disabled={disabled}
              aria-invalid={fieldState.invalid}
            />
            <FieldDescription>Aparece no cardápio, junto do preço com desconto.</FieldDescription>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />

      <Field>
        <FieldLabel>Desconto</FieldLabel>
        <Controller
          name="discountType"
          control={control}
          render={({ field }) => (
            <DiscountTypeToggle
              value={field.value}
              disabled={disabled}
              onChange={(next) => {
                field.onChange(next);
                form.setValue("value", next === "percent" ? 10 : 2, { shouldDirty: true, shouldValidate: true });
              }}
            />
          )}
        />
      </Field>
      <Controller
        name="value"
        control={control}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor="promotion-value">
              {type === "percent" ? "Porcentagem tirada do preço" : "Valor tirado de cada unidade"}
            </FieldLabel>
            <DiscountValueInput
              id="promotion-value"
              type={type}
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              disabled={disabled}
              invalid={fieldState.invalid}
              className="max-w-40"
            />
            <FieldDescription>Vale sobre o preço do item; adicionais e escolhas seguem com o preço deles.</FieldDescription>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />

      <FieldSet>
        <FieldLegend variant="label">O que entra na promoção</FieldLegend>
        <Controller
          name="categoryIds"
          control={control}
          render={({ field }) => (
            <Field>
              <FieldLabel htmlFor="promotion-categories">Categorias inteiras</FieldLabel>
              <MultiCombobox
                id="promotion-categories"
                items={categories}
                value={field.value.map(String)}
                onChange={(ids) => field.onChange(ids.map(Number))}
                getValue={(category) => String(category.id)}
                getLabel={(category) => category.name}
                disabled={disabled}
                placeholder="Ex.: Pastéis salgados"
                emptyMessage="Nenhuma categoria encontrada"
              />
            </Field>
          )}
        />
        <Controller
          name="itemIds"
          control={control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="promotion-items">Itens</FieldLabel>
              <MultiCombobox
                id="promotion-items"
                items={items}
                value={field.value}
                onChange={field.onChange}
                getValue={(item) => item.id}
                getLabel={(item) => item.name}
                disabled={disabled}
                invalid={fieldState.invalid}
                placeholder="Ex.: Pastel de carne"
                emptyMessage="Nenhum item encontrado"
              />
              <FieldDescription>Itens novos de uma categoria escolhida entram sozinhos.</FieldDescription>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        {covered.length > 0 && (
          <div className="rounded-lg border bg-muted/40">
            <p className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">
              No cardápio · {covered.length === 1 ? "1 item" : `${covered.length} itens`}
            </p>
            <ul className="max-h-44 divide-y overflow-y-auto text-sm">
              {covered.map((item) => {
                const promoted = promotedPrice(item.price, type, value);
                return (
                  <li key={item.id} className="flex items-center gap-2 px-3 py-1.5">
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    <span className="text-muted-foreground tabular-nums line-through">{formatCurrencyBRL(item.price)}</span>
                    <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />
                    <span className={promoted === 0 ? "font-semibold text-destructive tabular-nums" : "font-semibold text-success tabular-nums"}>
                      {formatCurrencyBRL(promoted)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </FieldSet>

      <FieldSet>
        <FieldLegend variant="label">Quando vale</FieldLegend>
        <Controller
          name="weekdays"
          control={control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel>Dias da semana</FieldLabel>
              <WeekdayPicker value={field.value} onChange={field.onChange} disabled={disabled} invalid={fieldState.invalid} />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          name="allDay"
          control={control}
          render={({ field }) => (
            <Field orientation="horizontal">
              <Switch id="promotion-all-day" checked={field.value} onCheckedChange={field.onChange} disabled={disabled} />
              <FieldLabel htmlFor="promotion-all-day" className="font-normal">
                O dia todo
              </FieldLabel>
            </Field>
          )}
        />
        {!allDay && (
          <Field data-invalid={Boolean(form.formState.errors.endTime)}>
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-2">
              <Clock aria-hidden className="ml-1 size-4 text-muted-foreground" />
              <Controller
                name="startTime"
                control={control}
                render={({ field }) => (
                  <TimeSelect id="promotion-start" label="Começa às" value={field.value} onChange={field.onChange} disabled={disabled} />
                )}
              />
              <span className="text-sm text-muted-foreground">até</span>
              <Controller
                name="endTime"
                control={control}
                render={({ field, fieldState }) => (
                  <TimeSelect
                    id="promotion-end"
                    label="Termina às"
                    value={field.value}
                    onChange={field.onChange}
                    invalid={fieldState.invalid}
                    disabled={disabled}
                  />
                )}
              />
            </div>
            <FieldDescription>O fim não entra (11:00 até 14:00 acaba às 13:59). Passa da meia-noite se o fim for antes do início.</FieldDescription>
            {form.formState.errors.endTime && <FieldError errors={[form.formState.errors.endTime]} />}
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="promotion-period">Período</FieldLabel>
          <Controller
            name="startsOn"
            control={control}
            render={({ field }) => (
              <ValidityField
                id="promotion-period"
                startsOn={field.value}
                endsOn={endsOn}
                disabled={disabled}
                onChange={({ startsOn, endsOn }) => {
                  field.onChange(startsOn);
                  form.setValue("endsOn", endsOn, { shouldDirty: true });
                }}
              />
            )}
          />
        </Field>
      </FieldSet>
    </FieldGroup>
  );
}
