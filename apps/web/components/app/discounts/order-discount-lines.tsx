import { BadgePercent } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL } from "@/utils/string";

type DiscountedOrder = {
  subtotal: number;
  couponCode: string | null;
  couponDiscount: number;
  manualDiscount: number;
  manualDiscountReason?: string | null;
};

/** Whether an order has a coupon or a discount given by hand. */
export const hasOrderDiscount = (order: DiscountedOrder) => order.couponDiscount > 0 || order.manualDiscount > 0;

/**
 * Subtotal, coupon and discount rows above an order's total (tracking page,
 * the board's detail). Nothing when the order has none.
 */
export function OrderDiscountLines({
  order,
  className,
  rowClassName = "flex justify-between gap-3",
  showReason = false,
}: {
  order: DiscountedOrder;
  className?: string;
  rowClassName?: string;
  /** Staff screens: why the discount was given. */
  showReason?: boolean;
}) {
  if (!hasOrderDiscount(order)) return null;
  return (
    <dl className={cn("flex flex-col gap-1 text-sm", className)}>
      <div className={cn(rowClassName, "text-muted-foreground")}>
        <dt>Subtotal</dt>
        <dd className="tabular-nums">{formatCurrencyBRL(order.subtotal)}</dd>
      </div>
      {order.couponDiscount > 0 && (
        <div className={cn(rowClassName, "text-success")}>
          <dt>
            Cupom <span className="font-mono font-medium tracking-wider">{order.couponCode}</span>
          </dt>
          <dd className="tabular-nums">−{formatCurrencyBRL(order.couponDiscount)}</dd>
        </div>
      )}
      {order.manualDiscount > 0 && (
        <div className={cn(rowClassName, "text-success")}>
          <dt>
            Desconto
            {showReason && order.manualDiscountReason && (
              <span className="text-muted-foreground"> · {order.manualDiscountReason}</span>
            )}
          </dt>
          <dd className="tabular-nums">−{formatCurrencyBRL(order.manualDiscount)}</dd>
        </div>
      )}
    </dl>
  );
}

/** "Happy hour · de R$ 12,00" under a line sold on promotion. */
export function LinePromotion({
  line,
  className,
}: {
  line: { listUnitPrice: number | null; promotionName: string | null; unitPrice: number };
  className?: string;
}) {
  if (!line.promotionName || line.listUnitPrice === null || line.listUnitPrice <= line.unitPrice) return null;
  return (
    <p className={cn("flex items-center gap-1 text-xs text-destructive", className)}>
      <BadgePercent aria-hidden className="size-3" />
      {line.promotionName} ·{" "}
      <span>
        de <s className="tabular-nums">{formatCurrencyBRL(line.listUnitPrice)}</s> por{" "}
        <span className="tabular-nums">{formatCurrencyBRL(line.unitPrice)}</span>
      </span>
    </p>
  );
}
