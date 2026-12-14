"use client";

import { useMemo } from "react";
import { Controller, useForm, useWatch, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowRight, BadgePercent, Clock, Gift } from "lucide-react";
import type { Promotion, PromotionInput } from "@react-menu/contracts";
import MultiCombobox from "@/components/app/multi-combobox";
import { DiscountTypeToggle, DiscountValueInput } from "@/components/app/discounts/discount-value-input";
import { ValidityField } from "@/components/app/discounts/validity-field";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { NumberStepper } from "@/components/app/number-stepper";
import { WeekdayPicker } from "@/components/app/discounts/weekday-picker";
import { formatCurrencyBRL } from "@/utils/string";

const NAME_MAX = 80;
/** The chosen side stands out, like `DiscountTypeToggle`. */
const PICKED = "flex-1 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary";
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora inválida.");

const promotionSchema = z
  .object({
    name: z.string().trim().min(2, "Dê um nome à promoção (2 letras ou mais).").max(NAME_MAX, `No máximo ${NAME_MAX} caracteres.`),
    /** price: off each unit; bundle: leve `buyQuantity`, pague `payQuantity`. */
    kind: z.enum(["price", "bundle"]),
    buyQuantity: z.number().int(),
    payQuantity: z.number().int(),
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
    if (values.kind === "bundle") {
      if (values.payQuantity < 1 || values.payQuantity >= values.buyQuantity)
        ctx.addIssue({ code: "custom", path: ["payQuantity"], message: "O cliente paga menos unidades do que leva." });
    } else if (values.value <= 0) ctx.addIssue({ code: "custom", path: ["value"], message: "O desconto precisa ser maior que zero." });
    if (values.kind === "price" && values.discountType === "percent" && values.value > 100)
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
  kind: "price",
  buyQuantity: 3,
  payQuantity: 2,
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
    kind: promotion.kind,
    buyQuantity: promotion.buyQuantity ?? EMPTY_PROMOTION.buyQuantity,
    payQuantity: promotion.payQuantity ?? EMPTY_PROMOTION.payQuantity,
    discountType: promotion.discountType,
    // A bundle keeps 0%: the form starts the price fields from the default.
    value: promotion.kind === "bundle" ? EMPTY_PROMOTION.value : promotion.value,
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
  const rule =
    values.kind === "bundle"
      ? { kind: "bundle" as const, buyQuantity: values.buyQuantity, payQuantity: values.payQuantity }
      : { kind: "price" as const, discountType: values.discountType, value: values.value };
  return {
    name: values.name.trim(),
    ...rule,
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
  const [type, value, itemIds, categoryIds, allDay, endsOn, kind, buy, pay] = useWatch({
    control,
    name: ["discountType", "value", "itemIds", "categoryIds", "allDay", "endsOn", "kind", "buyQuantity", "payQuantity"],
  });
  const bundle = kind === "bundle";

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

      <Controller
        name="kind"
        control={control}
        render={({ field }) => (
          <Field>
            <FieldLabel>Tipo</FieldLabel>
            <ToggleGroup
              aria-label="Tipo de promoção"
              variant="outline"
              value={[field.value]}
              onValueChange={(next: string[]) => next[0] && field.onChange(next[0])}
              disabled={disabled}
              className="w-full"
            >
              <ToggleGroupItem value="price" className={PICKED}>
                <BadgePercent /> Desconto no preço
              </ToggleGroupItem>
              <ToggleGroupItem value="bundle" className={PICKED}>
                <Gift /> Leve N, pague M
              </ToggleGroupItem>
            </ToggleGroup>
          </Field>
        )}
      />

      {bundle ? (
        <Field data-invalid={Boolean(form.formState.errors.payQuantity)}>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm">Leve</span>
            <Controller
              name="buyQuantity"
              control={control}
              render={({ field }) => (
                <NumberStepper
                  id="promotion-buy"
                  label="Quantos o cliente leva"
                  className="w-36"
                  value={field.value}
                  onChange={(next) => {
                    field.onChange(next);
                    if (pay >= next) form.setValue("payQuantity", next - 1, { shouldDirty: true });
                  }}
                  min={2}
                  max={20}
                  disabled={disabled}
                />
              )}
            />
            <span className="text-sm">pague</span>
            <Controller
              name="payQuantity"
              control={control}
              render={({ field, fieldState }) => (
                <NumberStepper
                  id="promotion-pay"
                  label="Quantos o cliente paga"
                  className="w-36"
                  value={field.value}
                  onChange={field.onChange}
                  min={1}
                  max={Math.max(1, buy - 1)}
                  disabled={disabled}
                  invalid={fieldState.invalid}
                />
              )}
            />
          </div>
          <FieldDescription>
            Conta as unidades dos itens da promoção no pedido todo, misturando sabores: a cada {buy}, {buy - pay > 1 ? `as ${buy - pay} mais baratas saem` : "a mais barata sai"} de graça (os adicionais seguem pagos). Não soma com outra promoção: vale a que der mais desconto.
          </FieldDescription>
          {form.formState.errors.payQuantity && <FieldError errors={[form.formState.errors.payQuantity]} />}
        </Field>
      ) : (
        <>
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
        </>
      )}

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
                const promoted = bundle ? item.price : promotedPrice(item.price, type, value);
                return (
                  <li key={item.id} className="flex items-center gap-2 px-3 py-1.5">
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    {bundle ? (
                      <span className="tabular-nums">{formatCurrencyBRL(item.price)}</span>
                    ) : (
                      <>
                        <span className="text-muted-foreground tabular-nums line-through">{formatCurrencyBRL(item.price)}</span>
                        <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />
                        <span className={promoted === 0 ? "font-semibold text-destructive tabular-nums" : "font-semibold text-success tabular-nums"}>
                          {formatCurrencyBRL(promoted)}
                        </span>
                      </>
                    )}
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
