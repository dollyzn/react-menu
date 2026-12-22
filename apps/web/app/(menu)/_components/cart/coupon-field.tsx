"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react-sync";
import { ChevronRight, TicketPercent, X } from "lucide-react";
import type { OrderQuote } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { couponErrorMessage, couponSummary, normalizeCouponCode } from "@/lib/discounts";
import { formatCurrencyBRL } from "@/utils/string";
import { isEnter } from "@/lib/enter-key";

/**
 * "Tenho um cupom" at the checkout's review: the code is checked by the
 * API's quote (the same rules as the order), so the customer sees the
 * discount, or why it doesn't apply, before sending. `code` lives in the
 * bag (going back keeps it).
 */
export function CouponField({
  code,
  onCodeChange,
  quote,
  error,
  checking,
}: {
  code: string | null;
  onCodeChange: (code: string | null) => void;
  quote: OrderQuote | undefined;
  error: unknown;
  checking: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const refusal = code ? couponErrorMessage(error) : null;
  const applied = code && quote?.coupon && !refusal && !checking;

  if (applied) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-3"
        role="status"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
          <TicketPercent className="size-4" />
        </span>
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold">
            <span className="font-mono tracking-wider">{quote.coupon!.code}</span> aplicado
          </p>
          <p className="text-muted-foreground">
            −{formatCurrencyBRL(quote.couponDiscount)} · {couponSummary(quote.coupon!)}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Remover o cupom ${quote.coupon!.code}`}
          onClick={() => {
            onCodeChange(null);
            setDraft("");
            setOpen(false);
          }}
        >
          <X />
        </Button>
      </motion.div>
    );
  }

  if (!open && !code) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group flex w-full items-center gap-3 rounded-xl border bg-card p-3 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <TicketPercent className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">Tem um cupom?</span>
          <span className="block text-xs text-muted-foreground">Toque para adicionar o código</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </button>
    );
  }

  const apply = () => {
    const next = normalizeCouponCode(draft);
    if (next.length >= 3) onCodeChange(next);
  };
  const close = () => {
    setDraft("");
    setOpen(false);
    if (code) onCodeChange(null);
  };

  return (
    <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl border bg-card p-3">
      <Field data-invalid={Boolean(refusal)} className="gap-2">
        <div className="flex items-center justify-between gap-2">
          <FieldLabel htmlFor="checkout-coupon" className="gap-2">
            <TicketPercent className="size-4 text-primary" /> Cupom de desconto
          </FieldLabel>
          <Button type="button" variant="ghost" size="xs" className="-my-1 text-muted-foreground" onClick={close}>
            Cancelar
          </Button>
        </div>
        <div className="flex gap-2">
          <Input
            id="checkout-coupon"
            value={draft}
            autoFocus={!code}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={30}
            placeholder="Ex.: BEMVINDO10"
            aria-invalid={Boolean(refusal)}
            className="h-10 min-w-0 flex-1 font-mono tracking-wider uppercase placeholder:font-sans placeholder:tracking-normal placeholder:normal-case"
            onChange={(event) => {
              setDraft(normalizeCouponCode(event.target.value));
              if (code) onCodeChange(null);
            }}
            onKeyDown={(event) => {
              // Enter applies the code; it must not send the order.
              if (event.key !== "Enter") return;
              event.preventDefault();
              if (isEnter(event)) apply();
            }}
          />
          <Button type="button" className="h-10 min-w-22" disabled={draft.length < 3 || checking} onClick={apply}>
            {checking ? <Spinner /> : "Aplicar"}
          </Button>
        </div>
        <AnimatePresence initial={false}>
          {refusal && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
              <FieldError>{refusal}</FieldError>
            </motion.div>
          )}
        </AnimatePresence>
      </Field>
    </motion.div>
  );
}

/** Subtotal, savings and discounts above the total, when there is any. */
export function QuoteBreakdown({ quote }: { quote: OrderQuote }) {
  if (!quote.couponDiscount && !quote.manualDiscount && !quote.promotionSavings) return null;
  return (
    <dl className="flex flex-col gap-1 text-sm">
      <div className="flex justify-between text-muted-foreground">
        <dt>Subtotal</dt>
        <dd className="tabular-nums">{formatCurrencyBRL(quote.subtotal)}</dd>
      </div>
      {quote.couponDiscount > 0 && (
        <div className="flex justify-between text-success">
          <dt>Cupom {quote.coupon?.code}</dt>
          <dd className="tabular-nums">−{formatCurrencyBRL(quote.couponDiscount)}</dd>
        </div>
      )}
      {quote.manualDiscount > 0 && (
        <div className="flex justify-between text-success">
          <dt>Desconto</dt>
          <dd className="tabular-nums">−{formatCurrencyBRL(quote.manualDiscount)}</dd>
        </div>
      )}
      {quote.promotionSavings > 0 && (
        <p className="text-xs text-success">
          Você já economiza {formatCurrencyBRL(quote.promotionSavings + quote.couponDiscount + quote.manualDiscount)} neste pedido.
        </p>
      )}
    </dl>
  );
}
