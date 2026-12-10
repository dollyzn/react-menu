"use client";

import { toast } from "sonner";
import type { Order } from "@react-menu/contracts";
import { DiscountDialog, type DiscountChoice } from "@/components/app/discounts/discount-dialog";
import { useStoreRole } from "@/hooks/use-store-role";
import { useGetStoreByIdQuery } from "@/redux/features/store/storeApi";
import { useSetOrderDiscountMutation } from "@/redux/features/discount/discountApi";
import { getErrorMessage } from "@/utils/get-error-message";
import { formatCurrencyBRL } from "@/utils/string";

/**
 * "Dar desconto" fits an order paid at the counter with nothing received
 * yet (ADR 0029): online orders are charged as placed, and money already
 * received isn't given back by a discount. The API checks it again.
 */
export const canDiscount = (order: Order) =>
  order.paymentMethod === "counter" &&
  order.channel !== "partner" &&
  order.paymentStatus !== "paid" &&
  order.amountPaid === 0 &&
  order.status !== "completed" &&
  order.status !== "cancelled";

/** The board's "Dar desconto": a discount by hand on an unpaid counter order. */
export function OrderDiscountDialog({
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
  const role = useStoreRole(storeId);
  const { data: store } = useGetStoreByIdQuery(storeId);
  const [setDiscount] = useSetOrderDiscountMutation();

  const apply = async ({ discount }: DiscountChoice) => {
    try {
      const updated = await setDiscount({ storeId, orderId: order.id, discount }).unwrap();
      toast.success(
        !discount
          ? `Desconto do pedido #${order.number} retirado`
          : updated.total === 0
            ? `Pedido #${order.number} virou cortesia`
            : `Pedido #${order.number} agora custa ${formatCurrencyBRL(updated.total)}`
      );
      return null;
    } catch (error) {
      return getErrorMessage(error, "Não foi possível dar o desconto.");
    }
  };

  return (
    <DiscountDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Desconto no pedido #${order.number}`}
      description={`${order.customerName} · antes de receber o pagamento.`}
      subtotal={order.subtotal}
      fixedCoupon={order.couponDiscount > 0 && order.couponCode ? { code: order.couponCode, off: order.couponDiscount } : null}
      initial={{
        discount:
          order.manualDiscount > 0
            ? { type: "amount", value: order.manualDiscount, reason: order.manualDiscountReason ?? undefined }
            : null,
        couponCode: null,
      }}
      coupon={null}
      allowCoupon={false}
      limitPercent={role === "manager" ? null : (store?.attendantDiscountLimit ?? 0)}
      onApply={apply}
    />
  );
}
