"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Info, TicketPercent, X } from "lucide-react";
import type { CouponTerms, DiscountType, ManualDiscountInput } from "@react-menu/contracts";
import { ResponsiveModal } from "@/components/app/responsive-modal";
import { DiscountTypeToggle, DiscountValueInput } from "@/components/app/discounts/discount-value-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  attendantAllowance,
  couponDiscount,
  couponSummary,
  DISCOUNT_REASONS,
  discountValueLabel,
  manualDiscountAmount,
  normalizeCouponCode,
  orderTotals,
} from "@/lib/discounts";
import { formatPercent } from "@/lib/card-fee";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL } from "@/utils/string";

const QUICK: Record<DiscountType, number[]> = { percent: [5, 10, 15, 20], amount: [2, 5, 10, 20] };
const REASON_MAX = 120;

/** What the dialog applies: a discount by hand and, at the POS, a coupon. */
export type DiscountChoice = { discount: ManualDiscountInput | null; couponCode: string | null };

/**
 * "Dar desconto" (the POS ticket and the board's unpaid orders): a percent or
 * R$ off with its reason, quick values, the attendant's limit said up front,
 * and at the POS a coupon code. `onApply` checks it with the API and answers
 * the refusal to show (null: applied). The coupon goes first; the discount
 * by hand comes off what is left, as the API does.
 */
export function DiscountDialog({
  open,
  onOpenChange,
  subtotal,
  initial,
  coupon,
  allowCoupon,
  limitPercent,
  onApply,
  title = "Desconto",
  description,
  fixedCoupon = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The order's items (promotions applied). */
  subtotal: number;
  initial: DiscountChoice;
  /** The coupon applied now (its terms, for the preview). */
  coupon: CouponTerms | null;
  allowCoupon: boolean;
  /** Attendants' limit in percent of the subtotal; null: a manager (none). */
  limitPercent: number | null;
  onApply: (choice: DiscountChoice) => Promise<string | null>;
  title?: string;
  description?: string;
  /** An order's coupon, already taken off (the board): kept as it is. */
  fixedCoupon?: { code: string; off: number } | null;
}) {
  const [type, setType] = useState<DiscountType>(initial.discount?.type ?? "percent");
  const [value, setValue] = useState<number>(initial.discount?.value ?? Number.NaN);
  const [reason, setReason] = useState(initial.discount?.reason ?? "");
  const [code, setCode] = useState(initial.couponCode ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Each opening starts from what the ticket (or the order) has now.
  const reset = () => {
    setType(initial.discount?.type ?? "percent");
    setValue(initial.discount?.value ?? Number.NaN);
    setReason(initial.discount?.reason ?? "");
    setCode(initial.couponCode ?? "");
    setError(null);
  };
  const [openedWith, setOpenedWith] = useState(open);
  if (open !== openedWith) {
    setOpenedWith(open);
    if (open) reset();
  }

  const hasValue = Number.isFinite(value) && value > 0;
  // The preview uses the coupon on screen only while its code is the one applied.
  const previewCoupon = coupon && normalizeCouponCode(code) === coupon.code ? coupon : null;
  const couponOff = fixedCoupon ? fixedCoupon.off : previewCoupon ? couponDiscount(previewCoupon, subtotal) : 0;
  const couponLabel = fixedCoupon?.code ?? previewCoupon?.code;
  const manualOff = hasValue ? manualDiscountAmount({ type, value }, subtotal - couponOff) : 0;
  const totals = orderTotals(subtotal, couponOff, manualOff);
  const allowance = limitPercent === null ? null : attendantAllowance(subtotal, limitPercent);
  const overLimit = allowance !== null && manualOff > allowance + 0.005;
  const tooMuch = type === "percent" && hasValue && value > 100;

  const apply = async (choice: DiscountChoice) => {
    setBusy(true);
    setError(null);
    const refusal = await onApply(choice).finally(() => setBusy(false));
    if (refusal) setError(refusal);
    else onOpenChange(false);
  };

  const submit = () =>
    apply({
      discount: hasValue ? { type, value, ...(reason.trim() && { reason: reason.trim() }) } : null,
      couponCode: allowCoupon ? normalizeCouponCode(code) || null : null,
    });

  const had = Boolean(initial.discount || initial.couponCode);

  return (
    <ResponsiveModal open={open} onOpenChange={(next) => !busy && onOpenChange(next)} title={title} description={description} className="sm:max-w-md">
      <div className="flex flex-col gap-5 p-4 pt-2">
        {allowCoupon && (
          <>
            <Field>
              <FieldLabel htmlFor="discount-coupon">Cupom</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <TicketPercent />
                </InputGroupAddon>
                <InputGroupInput
                  id="discount-coupon"
                  value={code}
                  onChange={(event) => setCode(normalizeCouponCode(event.target.value))}
                  placeholder="Código do cliente"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={30}
                  className="font-mono tracking-wider uppercase"
                />
                {code && (
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton size="icon-xs" aria-label="Apagar o código" onClick={() => setCode("")}>
                      <X />
                    </InputGroupButton>
                  </InputGroupAddon>
                )}
              </InputGroup>
              <FieldDescription>
                {previewCoupon
                  ? `${couponSummary(previewCoupon)}.`
                  : "Confira na hora de aplicar. Cupons por cliente pedem o celular na comanda."}
              </FieldDescription>
            </Field>
            <Separator />
          </>
        )}

        <FieldSet>
          <FieldLegend variant="label">Desconto na hora</FieldLegend>
          <DiscountTypeToggle
            value={type}
            onChange={(next) => {
              setType(next);
              setValue(Number.NaN);
            }}
            disabled={busy}
          />
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              aria-label="Valores rápidos"
              variant="outline"
              size="sm"
              value={hasValue && QUICK[type].includes(value) ? [String(value)] : []}
              onValueChange={(next: string[]) => next[0] && setValue(Number(next[0]))}
              disabled={busy}
            >
              {QUICK[type].map((quick) => (
                <ToggleGroupItem key={quick} value={String(quick)} className="tabular-nums">
                  {discountValueLabel(type, quick)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <DiscountValueInput
              type={type}
              value={value}
              onChange={setValue}
              disabled={busy}
              invalid={overLimit || tooMuch}
              className="w-28 flex-1"
              aria-label="Valor do desconto"
            />
          </div>
          {allowance !== null && (
            <p className={cn("flex items-start gap-1.5 text-xs", overLimit ? "text-destructive" : "text-muted-foreground")}>
              <Info aria-hidden className="mt-px size-3.5 shrink-0" />
              {limitPercent === 0
                ? "Nesta loja só gerentes dão desconto. O cupom do cliente vale."
                : `Você pode dar até ${formatPercent(limitPercent!)} (${formatCurrencyBRL(allowance)} neste pedido). Mais que isso, peça a um gerente.`}
            </p>
          )}
          <Field>
            <FieldLabel htmlFor="discount-reason">Motivo (opcional)</FieldLabel>
            <div className="flex flex-wrap gap-1.5">
              {DISCOUNT_REASONS.map((option) => (
                <Button
                  key={option}
                  type="button"
                  size="xs"
                  variant={reason === option ? "default" : "outline"}
                  className="rounded-full"
                  aria-pressed={reason === option}
                  onClick={() => setReason(reason === option ? "" : option)}
                  disabled={busy}
                >
                  {option}
                </Button>
              ))}
            </div>
            <Input
              id="discount-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={REASON_MAX}
              placeholder="Ou escreva o motivo"
              disabled={busy}
            />
          </Field>
        </FieldSet>

        <dl className="flex flex-col gap-1 rounded-xl bg-muted/50 p-3 text-sm">
          <div className="flex justify-between text-muted-foreground">
            <dt>Itens</dt>
            <dd className="tabular-nums">{formatCurrencyBRL(subtotal)}</dd>
          </div>
          {totals.couponDiscount > 0 && (
            <div className="flex justify-between text-success">
              <dt>Cupom {couponLabel}</dt>
              <dd className="tabular-nums">−{formatCurrencyBRL(totals.couponDiscount)}</dd>
            </div>
          )}
          {totals.manualDiscount > 0 && (
            <div className="flex justify-between text-success">
              <dt>Desconto {type === "percent" ? formatPercent(value) : ""}</dt>
              <dd className="tabular-nums">−{formatCurrencyBRL(totals.manualDiscount)}</dd>
            </div>
          )}
          <div className="mt-1 flex justify-between border-t pt-2 text-base font-semibold">
            <dt>Total</dt>
            <dd className="tabular-nums">{totals.total === 0 ? "Cortesia" : formatCurrencyBRL(totals.total)}</dd>
          </div>
        </dl>

        <AnimatePresence initial={false}>
          {error && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="flex gap-2 border-t bg-card p-4 tall:sticky tall:bottom-0">
        {had && (
          <Button
            variant="ghost"
            className="text-destructive"
            disabled={busy}
            onClick={() => void apply({ discount: null, couponCode: null })}
          >
            Tirar desconto
          </Button>
        )}
        <Button
          className="ml-auto min-w-32"
          loading={busy}
          disabled={overLimit || tooMuch || (!hasValue && !(allowCoupon && code.length >= 3) && !had)}
          onClick={() => void submit()}
        >
          Aplicar
        </Button>
      </div>
    </ResponsiveModal>
  );
}
