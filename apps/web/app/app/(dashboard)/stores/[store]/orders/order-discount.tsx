"use client";

import { toast } from "sonner";
import type { Order } from "@react-menu/contracts";
import type { ManualDiscountInput } from "@react-menu/contracts";
import { AdjustmentDialog } from "@/components/app/discounts/adjustment-dialog";
import { DiscountDialog, type DiscountChoice } from "@/components/app/discounts/discount-dialog";
import { useStoreRole } from "@/hooks/use-store-role";
import { useGetStoreByIdQuery } from "@/redux/features/store/storeApi";
import {
  useSetOrderDiscountMutation,
  useSetOrderSurchargeMutation,
} from "@/redux/features/discount/discountApi";
import { getErrorMessage } from "@/utils/get-error-message";
import { formatCurrencyBRL } from "@/utils/string";

/**
 * "Dar desconto" and "Adicionar valor" fit an order paid at the counter with nothing received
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
      given={lineDiscountsOf(order)}
      surcharge={order.surcharge}
      onApply={apply}
    />
  );
}

/** What the order's lines' own discounts (given at the POS) took off, together. */
export const lineDiscountsOf = (order: Order) =>
  Math.round(order.items.reduce((sum, line) => sum + (line.discount ?? 0), 0) * 100) / 100;

/** The board's "Adicionar valor": a surcharge (packaging, a service fee) on an unpaid counter order. */
export function OrderSurchargeDialog({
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
  const [setSurcharge] = useSetOrderSurchargeMutation();

  const apply = async (surcharge: ManualDiscountInput | null) => {
    try {
      const updated = await setSurcharge({ storeId, orderId: order.id, surcharge }).unwrap();
      toast.success(
        surcharge
          ? `Pedido #${order.number} agora custa ${formatCurrencyBRL(updated.total)}`
          : `Adicional do pedido #${order.number} retirado`
      );
      return null;
    } catch (error) {
      return getErrorMessage(error, "Não foi possível adicionar o valor.");
    }
  };

  return (
    <AdjustmentDialog
      open={open}
      onOpenChange={onOpenChange}
      kind="surcharge"
      title={`Adicional no pedido #${order.number}`}
      description={`${order.customerName} · antes de receber o pagamento.`}
      base={order.subtotal}
      baseLabel="Pedido"
      before={Math.round((order.total - order.surcharge) * 100) / 100}
      initial={
        order.surcharge > 0
          ? { type: "amount", value: order.surcharge, reason: order.surchargeReason ?? undefined }
          : null
      }
      onApply={apply}
    />
  );
}
