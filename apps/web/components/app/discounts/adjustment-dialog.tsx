"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react-sync";
import { Info } from "lucide-react";
import type { DiscountType, ManualDiscountInput } from "@react-menu/contracts";
import { ResponsiveModal } from "@/components/app/responsive-modal";
import { AdjustmentFields, useAdjustment } from "@/components/app/discounts/adjustment-fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DISCOUNT_REASONS, manualDiscountAmount, SURCHARGE_REASONS, surchargeAmount } from "@/lib/discounts";
import { formatPercent } from "@/lib/card-fee";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL } from "@/utils/string";

const QUICK: Record<"discount" | "surcharge", Record<DiscountType, number[]>> = {
  discount: { percent: [5, 10, 15, 20], amount: [1, 2, 5, 10] },
  surcharge: { percent: [5, 10, 15, 20], amount: [1, 2, 3, 5] },
};

/**
 * A value changed by hand on one thing (ADR 0029): a discount on one line
 * of the POS ticket, or a surcharge ("Adicional": packaging, a service
 * fee) on the order. `base` is what it counts on (the line, or the order's
 * items); the preview ends on `before` changed by it. `onApply` answers the
 * refusal to show (null: applied).
 */
export function AdjustmentDialog({
  open,
  onOpenChange,
  kind,
  title,
  description,
  base,
  baseLabel,
  before,
  initial,
  allowance = null,
  limitPercent = null,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: "discount" | "surcharge";
  title: string;
  description?: string;
  /** What the percent counts on. */
  base: number;
  baseLabel: string;
  /** The total before this value (the line, or the order with its discounts). */
  before: number;
  initial: ManualDiscountInput | null;
  /** Discounts: the most an attendant may still give here (null: a manager). */
  allowance?: number | null;
  limitPercent?: number | null;
  onApply: (input: ManualDiscountInput | null) => Promise<string | null> | string | null;
}) {
  const { adjustment, setAdjustment, hasValue, tooMuch, input } = useAdjustment(open, initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openedWith, setOpenedWith] = useState(open);
  if (open !== openedWith) {
    setOpenedWith(open);
    if (open) setError(null);
  }

  const discount = kind === "discount";
  const amount = hasValue
    ? discount
      ? manualDiscountAmount(adjustment, base)
      : surchargeAmount(adjustment, base)
    : 0;
  const overLimit = discount && allowance !== null && amount > allowance + 0.005;
  const canApply = !busy && !overLimit && !tooMuch && (hasValue || Boolean(initial));
  const after = Math.max(0, Math.round((before + (discount ? -amount : amount)) * 100) / 100);

  const apply = async (next: ManualDiscountInput | null) => {
    setBusy(true);
    setError(null);
    try {
      const refusal = await onApply(next);
      if (refusal) setError(refusal);
      else onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => !busy && onOpenChange(next)}
      title={title}
      description={description}
      className="sm:max-w-md"
    >
      {/* A form: Enter in the value or the reason applies (a phone's keyboard closes). */}
      <form
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          if (canApply) void apply(input);
        }}
      >
        <div className="flex flex-col gap-5 p-4 pt-2">
          <AdjustmentFields
            id={kind}
            legend={discount ? "Desconto" : "Valor a mais"}
            value={adjustment}
            onChange={setAdjustment}
            quick={QUICK[kind]}
            reasons={discount ? DISCOUNT_REASONS : SURCHARGE_REASONS}
            invalid={overLimit || tooMuch}
            disabled={busy}
            valueLabel={discount ? "Valor do desconto" : "Valor do adicional"}
            note={
              discount &&
              allowance !== null && (
                <p
                  className={cn(
                    "flex items-start gap-1.5 text-xs",
                    overLimit ? "text-destructive" : "text-muted-foreground"
                  )}
                >
                  <Info aria-hidden className="mt-px size-3.5 shrink-0" />
                  {limitPercent === 0
                    ? "Nesta loja só gerentes dão desconto."
                    : `Com os outros descontos do pedido, você ainda pode dar ${formatCurrencyBRL(allowance)}${limitPercent ? ` (até ${formatPercent(limitPercent)} do pedido)` : ""}. Mais que isso, peça a um gerente.`}
                </p>
              )
            }
          />

          <dl className="flex flex-col gap-1 rounded-xl bg-muted/50 p-3 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <dt>{baseLabel}</dt>
              <dd className="tabular-nums">{formatCurrencyBRL(before)}</dd>
            </div>
            {amount > 0 && (
              <div className={cn("flex justify-between", discount ? "text-success" : "text-foreground")}>
                <dt>
                  {discount ? "Desconto" : "Adicional"}{" "}
                  {adjustment.type === "percent" ? formatPercent(adjustment.value) : ""}
                </dt>
                <dd className="tabular-nums">
                  {discount ? "−" : "+"}
                  {formatCurrencyBRL(amount)}
                </dd>
              </div>
            )}
            <div className="mt-1 flex justify-between border-t pt-2 text-base font-semibold">
              <dt>{discount ? "Fica" : "Total"}</dt>
              <dd className="tabular-nums">{formatCurrencyBRL(after)}</dd>
            </div>
          </dl>

          <AnimatePresence initial={false}>
            {error && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
              >
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="flex gap-2 border-t bg-card p-4 tall:sticky tall:bottom-0">
          {initial && (
            <Button variant="ghost" className="text-destructive" disabled={busy} onClick={() => void apply(null)}>
              {discount ? "Tirar desconto" : "Tirar adicional"}
            </Button>
          )}
          <Button type="submit" className="ml-auto min-w-32" loading={busy} disabled={!canApply}>
            Aplicar
          </Button>
        </div>
      </form>
    </ResponsiveModal>
  );
}
