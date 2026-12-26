"use client";

import { useState } from "react";
import { Radio } from "@base-ui/react/radio";
import { Lock } from "lucide-react";
import type { OnlinePaymentMethod, PublicOrder } from "@react-menu/contracts";
import { RadioGroup } from "@/components/ui/radio-group";
import { CHECKOUT_METHODS } from "@/lib/payment-methods";
import { formatCurrencyBRL } from "@/utils/string";
import { CardPayment } from "./card-payment";
import { PixPayment } from "./pix-payment";

/**
 * Pays an order waiting for payment, right on its page (ADR 0015): each
 * online method is a panel; the store's gateway decides which are offered.
 */
export function PaymentPanel({ order }: { order: PublicOrder }) {
  const checkout = order.checkout;
  const initial: OnlinePaymentMethod =
    order.payment?.method ??
    (order.paymentMethod === "pix" || order.paymentMethod === "card" ? order.paymentMethod : "pix");
  const [chosen, setChosen] = useState<OnlinePaymentMethod>(initial);
  if (!checkout || checkout.methods.length === 0) return null;
  const method = checkout.methods.includes(chosen) ? chosen : checkout.methods[0];

  return (
    <section aria-labelledby="payment-title" className="mt-6 rounded-2xl border bg-card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="payment-title" className="font-semibold">
          Pagamento
        </h2>
        <span className="text-lg font-bold tabular-nums">{formatCurrencyBRL(order.total)}</span>
      </div>

      {checkout.methods.length > 1 && (
        <RadioGroup
          aria-label="Forma de pagamento"
          value={method}
          onValueChange={(value) => setChosen(value as OnlinePaymentMethod)}
          className="mt-3 grid-cols-2"
        >
          {checkout.methods.map((value) => {
            const { label, icon: Icon } = CHECKOUT_METHODS[value];
            return (
              // A segment, not a dot: same radio semantics (arrow keys) as the shadcn RadioGroupItem.
              <Radio.Root
                key={value}
                value={value}
                className="flex items-center justify-center gap-2 rounded-xl border p-2.5 text-sm font-medium transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:border-primary data-checked:bg-primary/5 data-checked:text-primary"
              >
                <Icon className="size-4" /> {label}
              </Radio.Root>
            );
          })}
        </RadioGroup>
      )}

      <div className="mt-4">
        {method === "pix" ? (
          <PixPayment order={order} />
        ) : (
          <CardPayment
            order={order}
            publicKey={checkout.mercadoPagoPublicKey}
            maxInstallments={checkout.maxInstallments}
            cardFees={checkout.cardFees ?? null}
          />
        )}
      </div>

      <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
        <Lock className="size-3" /> Pagamento processado pelo Mercado Pago
      </p>
    </section>
  );
}
