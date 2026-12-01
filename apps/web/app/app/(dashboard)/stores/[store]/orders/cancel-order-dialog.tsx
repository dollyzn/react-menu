"use client";

import { toast } from "sonner";
import type { Order } from "@react-menu/contracts";
import { AlertDialogDestructive } from "@/components/app/alert-dialog-destructive";
import { useCancelOrderMutation } from "@/redux/features/order/orderApi";

/**
 * The counter may drop (instead of a manager cancelling) an order still
 * waiting for its payment with nothing received: a POS order whose card was
 * refused on the machine, which never reached the kitchen.
 */
export const isDiscard = (order: Pick<Order, "status" | "amountPaid">) =>
  order.status === "pending_payment" && order.amountPaid <= 0;

/** What cancelling does to this order, in the confirmation. */
function consequences(order: Order, discard: boolean) {
  if (discard) {
    return "O pedido ainda não foi para a cozinha e nada foi pago. Ele sai do quadro. Esta ação não pode ser desfeita.";
  }
  const back = "O pedido sai da cozinha e o estoque usado é devolvido.";
  if (order.amountPaid <= 0) return `${back} Esta ação não pode ser desfeita.`;
  return `${back} O que foi pago online ou na maquininha é reembolsado ao cliente automaticamente; o que foi recebido no balcão, devolva em mãos. Esta ação não pode ser desfeita.`;
}

/** "Cancelar pedido" (or "Descartar pedido"), confirmed: the board's card and the detail. */
export function CancelOrderDialog({
  order,
  storeId,
  open,
  onOpenChange,
}: {
  order: Order;
  storeId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [cancel, { isLoading }] = useCancelOrderMutation();
  const discard = isDiscard(order);
  const action = discard ? "Descartar pedido" : "Cancelar pedido";
  return (
    <AlertDialogDestructive
      open={open}
      onOpenChange={onOpenChange}
      loading={isLoading}
      title={`${discard ? "Descartar" : "Cancelar"} o pedido #${order.number}?`}
      description={consequences(order, discard)}
      confirmLabel={action}
      onConfirm={async () => {
        await cancel({ storeId, orderId: order.id }).unwrap();
        onOpenChange(false);
        toast.success(`Pedido #${order.number} ${discard ? "descartado" : "cancelado"}`);
      }}
    />
  );
}
