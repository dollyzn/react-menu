"use client";

import type { ReactNode } from "react";
import { Controller, useForm, useWatch, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Shuffle, TicketPercent } from "lucide-react";
import type { Coupon, CouponInput } from "@react-menu/contracts";
import { DiscountTypeToggle, DiscountValueInput } from "@/components/app/discounts/discount-value-input";
import { ValidityField, validityLabel } from "@/components/app/discounts/validity-field";
import MultiCombobox from "@/components/app/multi-combobox";
import { NumberStepper } from "@/components/app/number-stepper";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Input } from "@/components/ui/input";
import MoneyInput from "@/components/ui/money-input";
import { Switch } from "@/components/ui/switch";
import { couponSummary, normalizeCouponCode } from "@/lib/discounts";
import { randomId } from "@/lib/idempotency";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL } from "@/utils/string";

const DESCRIPTION_MAX = 200;

const couponSchema = z
  .object({
    code: z
      .string()
      .min(3, "Use pelo menos 3 letras ou números.")
      .max(30, "No máximo 30 caracteres.")
      .regex(/^[A-Z0-9_-]+$/, "Só letras, números, - e _."),
    description: z.string().max(DESCRIPTION_MAX, `No máximo ${DESCRIPTION_MAX} caracteres.`),
    discountType: z.enum(["percent", "amount"]),
    value: z.number().refine(Number.isFinite, "Informe o desconto."),
    maxDiscount: z.number().nullable(),
    minSubtotal: z.number().nullable(),
    startsOn: z.string().nullable(),
    endsOn: z.string().nullable(),
    usageLimit: z.number().int().nullable(),
    perCustomerLimit: z.number().int().nullable(),
    firstOrderOnly: z.boolean(),
    /** "Só em alguns itens": on, the items and categories it covers (off: the whole order). */
    scoped: z.boolean(),
    itemIds: z.array(z.string()),
    categoryIds: z.array(z.number()),
  })
  .superRefine((values, ctx) => {
    if (values.value <= 0) ctx.addIssue({ code: "custom", path: ["value"], message: "O desconto precisa ser maior que zero." });
    if (values.discountType === "percent" && values.value > 100)
      ctx.addIssue({ code: "custom", path: ["value"], message: "No máximo 100%." });
    if (values.maxDiscount !== null && values.maxDiscount <= 0)
      ctx.addIssue({ code: "custom", path: ["maxDiscount"], message: "Informe o valor máximo." });
    if (values.minSubtotal !== null && values.minSubtotal <= 0)
      ctx.addIssue({ code: "custom", path: ["minSubtotal"], message: "Informe o valor mínimo." });
    if (values.scoped && !values.itemIds.length && !values.categoryIds.length)
      ctx.addIssue({ code: "custom", path: ["itemIds"], message: "Escolha itens ou categorias." });
  });

export type CouponFormValues = z.infer<typeof couponSchema>;

const EMPTY_COUPON: CouponFormValues = {
  code: "",
  description: "",
  discountType: "percent",
  value: 10,
  maxDiscount: null,
  minSubtotal: null,
  startsOn: null,
  endsOn: null,
  usageLimit: null,
  perCustomerLimit: 1,
  firstOrderOnly: false,
  scoped: false,
  itemIds: [],
  categoryIds: [],
};

export function couponValues(coupon: Coupon): CouponFormValues {
  return {
    code: coupon.code,
    description: coupon.description ?? "",
    discountType: coupon.discountType,
    value: coupon.value,
    maxDiscount: coupon.maxDiscount,
    minSubtotal: coupon.minSubtotal,
    startsOn: coupon.startsOn,
    endsOn: coupon.endsOn,
    usageLimit: coupon.usageLimit,
    perCustomerLimit: coupon.perCustomerLimit,
    firstOrderOnly: coupon.firstOrderOnly,
    scoped: coupon.scoped,
    itemIds: coupon.items.map((item) => item.id),
    categoryIds: coupon.categories.map((category) => category.id),
  };
}

export function couponInput(values: CouponFormValues): CouponInput {
  const { scoped, ...rest } = values;
  return {
    ...rest,
    description: values.description.trim() || null,
    maxDiscount: values.discountType === "percent" ? values.maxDiscount : null,
    itemIds: scoped ? values.itemIds : [],
    categoryIds: scoped ? values.categoryIds : [],
  };
}

export function useCouponForm(values?: CouponFormValues) {
  return useForm<CouponFormValues>({ resolver: zodResolver(couponSchema), defaultValues: EMPTY_COUPON, values });
}

/** Six characters easy to read aloud (no 0/O, 1/I). */
function randomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const seed = randomId().replace(/-/g, "");
  let code = "";
  for (let i = 0; i < 6; i++) code += alphabet[parseInt(seed.slice(i * 2, i * 2 + 2), 16) % alphabet.length];
  return code;
}

/** A limit that is off (null) until switched on: a card with its switch, the field inside when on. */
function OptionalLimit({
  id,
  label,
  description,
  enabled,
  onEnabledChange,
  disabled,
  children,
}: {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border p-3 transition-colors",
        enabled && "border-primary/40 bg-primary/5"
      )}
    >
      <Field orientation="horizontal" className="items-start">
        <FieldContent>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <FieldDescription className="text-xs">{description}</FieldDescription>
        </FieldContent>
        <Switch id={id} checked={enabled} onCheckedChange={onEnabledChange} disabled={disabled} />
      </Field>
      {enabled && children}
    </div>
  );
}

/** The coupon as the customer will read it, updated while it is filled. */
function CouponPreview({ values }: { values: CouponFormValues }) {
  const valid = Number.isFinite(values.value) && values.value > 0;
  const rules = [
    values.minSubtotal ? `a partir de ${formatCurrencyBRL(values.minSubtotal)}` : null,
    values.usageLimit !== null ? `${values.usageLimit} usos no total` : null,
    values.perCustomerLimit !== null ? `${values.perCustomerLimit}× por cliente` : null,
    values.firstOrderOnly ? "só no primeiro pedido" : null,
    values.scoped ? "só em alguns itens" : null,
    values.startsOn || values.endsOn ? validityLabel(values.startsOn, values.endsOn).toLowerCase() : null,
  ].filter(Boolean);
  return (
    <div className="relative flex items-center gap-4 overflow-hidden rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 p-4">
      <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
        <TicketPercent className="size-6" />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="truncate font-mono text-lg font-bold tracking-widest text-primary">{values.code || "CÓDIGO"}</p>
        <p className="text-sm font-medium">
          {valid
            ? couponSummary({
                ...values,
                maxDiscount: values.discountType === "percent" ? values.maxDiscount : null,
                // The scope is told in the rules under it.
                scoped: false,
              }).split(" · ")[0]
            : "Informe o desconto"}
        </p>
        <p className="text-xs text-muted-foreground">{rules.length ? rules.join(" · ") : "Sem regras: vale para qualquer pedido"}</p>
      </div>
    </div>
  );
}

/** A coupon: the code customers type, what it gives, and its limits. */
export function CouponFields({
  form,
  items,
  categories,
  disabled,
}: {
  form: UseFormReturn<CouponFormValues>;
  items: Item[];
  categories: Category[];
  disabled?: boolean;
}) {
  const { control } = form;
  const values = useWatch({ control }) as CouponFormValues;
  const set = <K extends keyof CouponFormValues>(name: K, value: CouponFormValues[K]) =>
    form.setValue(name, value as never, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });

  return (
    <FieldGroup>
      <CouponPreview values={values} />

      <div className="grid gap-4 sm:grid-cols-[1fr_1.2fr]">
        <Controller
          name="code"
          control={control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="coupon-code">Código</FieldLabel>
              <InputGroup>
                <InputGroupInput
                  id="coupon-code"
                  value={field.value}
                  onChange={(event) => field.onChange(normalizeCouponCode(event.target.value))}
                  onBlur={field.onBlur}
                  placeholder="PASTEL10"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={30}
                  disabled={disabled}
                  aria-invalid={fieldState.invalid}
                  className="font-mono tracking-wider uppercase"
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton size="xs" onClick={() => set("code", randomCode())} disabled={disabled}>
                    <Shuffle /> Gerar
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          name="description"
          control={control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="coupon-description">Descrição (opcional)</FieldLabel>
              <Input
                {...field}
                id="coupon-description"
                placeholder="Ex.: Campanha do Instagram"
                maxLength={DESCRIPTION_MAX}
                disabled={disabled}
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
      </div>
      <FieldDescription className="-mt-3">
        O cliente digita na sacola, ou o atendente no PDV; maiúsculas e minúsculas tanto faz.
      </FieldDescription>

      <FieldSet>
        <FieldLegend variant="label">Desconto</FieldLegend>
        <DiscountTypeToggle
          value={values.discountType}
          disabled={disabled}
          onChange={(type) => {
            set("discountType", type);
            set("value", type === "percent" ? 10 : 5);
          }}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Controller
            name="value"
            control={control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="coupon-value">
                  {values.discountType === "percent" ? "Porcentagem do pedido" : "Valor tirado do pedido"}
                </FieldLabel>
                <DiscountValueInput
                  id="coupon-value"
                  type={values.discountType}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  disabled={disabled}
                  invalid={fieldState.invalid}
                />
                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
              </Field>
            )}
          />
          {values.discountType === "percent" && (
            <Controller
              name="maxDiscount"
              control={control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="coupon-max">Desconto máximo (opcional)</FieldLabel>
                  <MoneyInput
                    id="coupon-max"
                    value={field.value ?? undefined}
                    placeholder="Sem teto"
                    onChange={(next) => field.onChange(next > 0 ? next : null)}
                    disabled={disabled}
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
          )}
        </div>
        <FieldDescription>Vale sobre os itens, já com as promoções.</FieldDescription>
      </FieldSet>

      <FieldSet>
        <FieldLegend variant="label">Regras</FieldLegend>
        <Field>
          <FieldLabel htmlFor="coupon-period">Período</FieldLabel>
          <ValidityField
            id="coupon-period"
            startsOn={values.startsOn}
            endsOn={values.endsOn}
            disabled={disabled}
            onChange={({ startsOn, endsOn }) => {
              set("startsOn", startsOn);
              set("endsOn", endsOn);
            }}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <OptionalLimit
            id="coupon-min-on"
            label="Pedido mínimo"
            description="Só a partir deste valor em itens."
            enabled={values.minSubtotal !== null}
            onEnabledChange={(on) => set("minSubtotal", on ? 30 : null)}
            disabled={disabled}
          >
            <Controller
              name="minSubtotal"
              control={control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <MoneyInput
                    aria-label="Valor do pedido mínimo"
                    value={field.value ?? 0}
                    onChange={field.onChange}
                    disabled={disabled}
                    aria-invalid={fieldState.invalid}
                  />
                  {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
          </OptionalLimit>
          <OptionalLimit
            id="coupon-usage-on"
            label="Limite de usos"
            description="Pedidos no total (cancelados devolvem)."
            enabled={values.usageLimit !== null}
            onEnabledChange={(on) => set("usageLimit", on ? 50 : null)}
            disabled={disabled}
          >
            <NumberStepper
              value={values.usageLimit ?? 1}
              onChange={(next) => set("usageLimit", next)}
              min={1}
              max={100000}
              label="limite de usos"
              disabled={disabled}
            />
          </OptionalLimit>
          <OptionalLimit
            id="coupon-customer-on"
            label="Limite por cliente"
            description="Vezes por celular. No PDV, pede o celular."
            enabled={values.perCustomerLimit !== null}
            onEnabledChange={(on) => set("perCustomerLimit", on ? 1 : null)}
            disabled={disabled}
          >
            <NumberStepper
              value={values.perCustomerLimit ?? 1}
              onChange={(next) => set("perCustomerLimit", next)}
              min={1}
              max={100}
              label="limite por cliente"
              disabled={disabled}
            />
          </OptionalLimit>
          <OptionalLimit
            id="coupon-first"
            label="Só no primeiro pedido"
            description="Para quem nunca pediu na loja."
            enabled={values.firstOrderOnly}
            onEnabledChange={(on) => set("firstOrderOnly", on)}
            disabled={disabled}
          />
        </div>
        <OptionalLimit
          id="coupon-scope-on"
          label="Só em alguns itens"
          description="O desconto conta só os itens e categorias escolhidos; o pedido mínimo conta o pedido todo."
          enabled={values.scoped}
          onEnabledChange={(on) => set("scoped", on)}
          disabled={disabled}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Controller
              name="categoryIds"
              control={control}
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="coupon-categories">Categorias inteiras</FieldLabel>
                  <MultiCombobox
                    id="coupon-categories"
                    items={categories}
                    value={field.value.map(String)}
                    onChange={(ids) => field.onChange(ids.map(Number))}
                    getValue={(category) => String(category.id)}
                    getLabel={(category) => category.name}
                    disabled={disabled}
                    placeholder="Ex.: Bebidas"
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
                  <FieldLabel htmlFor="coupon-items">Itens</FieldLabel>
                  <MultiCombobox
                    id="coupon-items"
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
                  {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
          </div>
        </OptionalLimit>
      </FieldSet>
    </FieldGroup>
  );
}
