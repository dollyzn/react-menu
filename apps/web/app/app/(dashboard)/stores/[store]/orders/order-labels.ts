import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Globe, Handshake, Store as StoreIcon, type LucideIcon } from "lucide-react";
import type { Order, OrderChannel, OrderStatus, PaymentAttemptStatus, PaymentMethod } from "@react-menu/contracts";
import { paidWith } from "@/components/app/payments/counter-methods";
import { formatCurrencyBRL } from "@/utils/string";

/** Staff-facing status names and colors (board, history, detail). */
export const STATUS: Record<OrderStatus, { label: string; tone: string }> = {
  pending_payment: { label: "Aguardando pagamento", tone: "bg-warning/15 text-warning" },
  received: { label: "Na fila", tone: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  preparing: { label: "Em preparo", tone: "bg-primary/15 text-primary" },
  ready: { label: "Pronto", tone: "bg-success/15 text-success" },
  completed: { label: "Entregue", tone: "bg-muted text-muted-foreground" },
  cancelled: { label: "Cancelado", tone: "bg-destructive/10 text-destructive" },
};

export const CHANNEL: Record<OrderChannel, { label: string; icon: LucideIcon }> = {
  online: { label: "Online", icon: Globe },
  pos: { label: "Balcão", icon: StoreIcon },
  partner: { label: "Parceiro", icon: Handshake },
};

export const PAYMENT: Record<PaymentMethod, string> = {
  counter: "Na retirada",
  pix: "Pix",
  card: "Cartão",
  point: "Maquininha",
  mercado_pago: "Mercado Pago (antigo)",
};

/** Online payment attempts in the order detail. */
export const ATTEMPT: Record<PaymentAttemptStatus, { label: string; tone: string }> = {
  pending: { label: "Aguardando", tone: "bg-warning/15 text-warning" },
  approved: { label: "Aprovado", tone: "bg-success/15 text-success" },
  rejected: { label: "Recusado", tone: "bg-destructive/10 text-destructive" },
  expired: { label: "Expirado", tone: "bg-muted text-muted-foreground" },
  refunded: { label: "Reembolsado", tone: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
};

export const toOptions = <K extends string>(record: Record<K, { label: string } | string>) =>
  (Object.keys(record) as K[]).map((value) => {
    const entry = record[value];
    return { value, label: typeof entry === "string" ? entry : entry.label };
  });

/** When an order was placed, for lists: "sex, 28/11 às 14:05". */
export const placedAt = (iso: string) => format(parseISO(iso), "EEE, dd/MM 'às' HH:mm", { locale: ptBR });

/** How it was paid, after "Pago": the counter's method, or the gateway's. */
const PAID_WITH: Partial<Record<PaymentMethod, string>> = {
  point: "na maquininha",
  pix: "no Pix",
  card: "no cartão",
  mercado_pago: "no Mercado Pago",
};

type PaymentFields = Pick<
  Order,
  "paymentStatus" | "paymentMethod" | "counterMethod" | "amountPaid" | "amountDue" | "payLaterAt" | "status"
>;

/**
 * The order's payment in a few words, the same on the board's card and in
 * the detail: paid (and how), refunded, not paid (cancelled or failed),
 * "Pagar depois", what is still to receive, or waiting for the payment.
 * `tone` colors it.
 */
export function paymentSummary(order: PaymentFields): { label: string; tone: string } {
  if (order.paymentStatus === "refunded") return { label: "Reembolsado", tone: "text-muted-foreground" };
  if (order.paymentStatus === "paid") {
    const how = order.counterMethod ? paidWith(order.counterMethod) : PAID_WITH[order.paymentMethod];
    return { label: how ? `Pago ${how}` : "Pago", tone: "text-success" };
  }
  // Cancelled (or its online payment failed) before it was paid: nothing is coming.
  if (order.status === "cancelled" || order.paymentStatus === "failed") {
    return { label: "Não pago", tone: "text-muted-foreground" };
  }
  const partlyPaid = order.amountPaid > 0;
  // "Pagar depois" (fiado): handed over unpaid, the managers follow it.
  if (order.payLaterAt) {
    return {
      label: `Pagar depois${partlyPaid ? ` · falta ${formatCurrencyBRL(order.amountDue)}` : ""}`,
      tone: "font-medium text-primary",
    };
  }
  // Paid, then items were added: only those are left to receive.
  if (partlyPaid) return { label: `Falta receber ${formatCurrencyBRL(order.amountDue)}`, tone: "font-medium text-warning" };
  if (order.paymentMethod === "counter" && order.status !== "pending_payment") {
    return { label: "Falta receber", tone: "text-muted-foreground" };
  }
  return { label: "Aguardando pagamento", tone: "text-muted-foreground" };
}

/**
 * Minutes an order in the queue or being made has gone without moving (no
 * new status, no pastry of it made), when that reaches the store's limit;
 * null otherwise or with the limit off. One still in the queue waits its
 * turn while the kitchen moves others (a rush): it counts from the kitchen's
 * last move (`kitchenMovedAt`, ms).
 */
export function stalledMinutes(
  order: Pick<Order, "status" | "movedAt" | "createdAt">,
  { now, stalledAfterMinutes, kitchenMovedAt }: { now: number; stalledAfterMinutes: number | null; kitchenMovedAt: number | null }
) {
  if (stalledAfterMinutes === null) return null;
  if (order.status !== "received" && order.status !== "preparing") return null;
  const movedAt = new Date(order.movedAt ?? order.createdAt).getTime();
  const since = order.status === "received" && kitchenMovedAt !== null ? Math.max(movedAt, kitchenMovedAt) : movedAt;
  const still = Math.max(0, Math.floor((now - since) / 60_000));
  return still >= stalledAfterMinutes ? still : null;
}
