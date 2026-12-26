import type { PublicOrder } from "@react-menu/contracts";
import { hasOrderDiscount, LineDiscount, LinePromotion, OrderDiscountLines } from "@/components/app/discounts/order-discount-lines";
import { addonLabels } from "@/lib/addon-label";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL } from "@/utils/string";

/** How the order was, or will be, paid. */
function paymentLine(order: PublicOrder) {
  // Paid, then something was added at the counter: that part is paid there.
  if (order.paymentStatus === "pending" && order.amountDue > 0 && order.amountDue < order.total) {
    return `Falta pagar ${formatCurrencyBRL(order.amountDue)} na retirada`;
  }
  if (order.paymentMethod === "counter") return order.paymentStatus === "paid" ? "Pago no balcão" : "Pagamento na retirada";
  if (order.paymentStatus === "refunded") return "Pagamento devolvido";
  if (order.paymentStatus !== "paid") return "Pagamento online pendente";
  const method = order.paymentMethod === "pix" ? " com Pix" : order.paymentMethod === "card" ? " com cartão" : "";
  const fee =
    order.payment?.status === "approved" && order.payment.fee > 0
      ? ` · + ${formatCurrencyBRL(order.payment.fee)} de taxa do cartão (total ${formatCurrencyBRL(
          order.payment.amount + order.payment.fee
        )})`
      : "";
  return `Pago online${method}${fee}`;
}

/** "Resumo": the lines, the discounts, the total and how it is paid. */
export function OrderSummary({ order }: { order: PublicOrder }) {
  return (
    <section className="mt-6 rounded-2xl border bg-card">
      <h2 className="border-b px-4 py-3 text-sm font-semibold">Resumo</h2>
      <ul className="divide-y">
        {order.items.map((line, index) => (
          <li key={index} className="flex justify-between gap-3 px-4 py-3 text-sm">
            <div>
              <p className="font-medium">
                {line.quantity}× {line.name}
              </p>
              {line.addons.length > 0 && (
                <p className="text-xs text-muted-foreground">+ {addonLabels(line.addons).join(", ")}</p>
              )}
              {line.notes && <p className="text-xs text-muted-foreground italic">“{line.notes}”</p>}
              <LinePromotion line={line} />
              <LineDiscount line={line} />
            </div>
            <span className="tabular-nums">{formatCurrencyBRL(line.total)}</span>
          </li>
        ))}
      </ul>
      <OrderDiscountLines order={order} className="border-t px-4 pt-3" />
      <div className={cn("flex justify-between px-4 py-3 font-semibold", !hasOrderDiscount(order) && "border-t")}>
        <span>Total</span>
        <span className="tabular-nums">{formatCurrencyBRL(order.total)}</span>
      </div>
      <p className="border-t px-4 py-3 text-xs text-muted-foreground">
        {paymentLine(order)}
      </p>
    </section>
  );
}
