"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { PayLaterCustomer, PayLaterOrder } from "@react-menu/contracts";
import { paidWith } from "@/components/app/payments/counter-methods";
import { ReceivePaymentDialog } from "@/components/app/payments/receive-payment-dialog";
import type { ChargeBatch } from "@/components/app/point/charge-subject";
import { PointChargeDialog } from "@/components/app/point/point-charge-dialog";
import { Badge } from "@/components/ui/badge";
import { useReceivePayLaterMutation } from "@/redux/features/order/orderApi";
import { useGetPointConfigQuery } from "@/redux/features/point/pointApi";
import { errorCode, getErrorMessage } from "@/utils/get-error-message";
import { formatCurrencyBRL } from "@/utils/string";

/** What a receipt is for: one order, or several of one customer. */
export type Receiving = { customer: PayLaterCustomer; orders: PayLaterOrder[] };

/** Several orders of one customer: one amount, one way of paying, one receipt per order. */
export function ReceiveSeveral({
  storeId,
  receiving,
  open,
  onClose,
}: {
  storeId: string;
  receiving: Receiving;
  open: boolean;
  onClose: () => void;
}) {
  const [receive, { isLoading }] = useReceivePayLaterMutation();
  const { data: point } = useGetPointConfigQuery(storeId);
  const [charging, setCharging] = useState<ChargeBatch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { customer, orders } = receiving;
  const amount = Math.round(orders.reduce((sum, order) => sum + order.amountDue, 0) * 100) / 100;
  // A machine charge only goes back whole, so it takes only orders that can't
  // be cancelled any more (ADR 0031).
  const onBoard = orders.filter((order) => order.status !== "completed").map((order) => `#${order.number}`);
  return (
    <>
      <ReceivePaymentDialog
        open={open}
        onClose={() => {
          setError(null);
          onClose();
        }}
        title={`Receber ${orders.length} pedidos de ${customer.name}`}
        badge={`${customer.name} · ${orders.map((order) => `#${order.number}`).join(", ")}`}
        total={amount}
        canCharge={Boolean(point?.available && point.terminals.length > 0)}
        machineOff={
          onBoard.length > 0
            ? `Só com todos entregues: ${onBoard.join(", ")} ainda ${onBoard.length === 1 ? "está" : "estão"} no quadro`
            : null
        }
        busy={isLoading}
        error={error}
        onConfirm={async (method) => {
          setError(null);
          if (method === "machine") {
            onClose();
            setCharging({ customerName: customer.name, orders, total: amount });
            return;
          }
          try {
            await receive({ storeId, orderIds: orders.map((order) => order.id), method, amount }).unwrap();
            toast.success(`${customer.name}: ${formatCurrencyBRL(amount)} recebidos ${paidWith(method)} (${orders.length} pedidos)`);
            onClose();
          } catch (err) {
            const message = getErrorMessage(err as { data?: { error?: string } }, "Não foi possível registrar o pagamento.");
            // The amount changed (one of them was received elsewhere): the list
            // is read again, and the next try starts from it, never this total.
            if (errorCode(err) === "E_AMOUNT_CHANGED") {
              toast.error(message);
              onClose();
              return;
            }
            setError(message);
          }
        }}
      >
        <Badge variant="secondary" className="self-center">
          Cada pedido fica pago com o valor dele
        </Badge>
      </ReceivePaymentDialog>
      <PointChargeDialog storeId={storeId} batch={charging} onClose={() => setCharging(null)} />
    </>
  );
}
