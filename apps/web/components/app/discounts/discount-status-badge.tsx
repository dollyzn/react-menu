import type { DiscountStatus } from "@react-menu/contracts";
import { Badge } from "@/components/ui/badge";
import { COUPON_STATUS_LABELS, DISCOUNT_STATUS_CLASS, DISCOUNT_STATUS_LABELS } from "@/lib/discounts";
import { cn } from "@/lib/utils";

/** Ativa / Agendada / Pausada / Encerrada (coupons in the masculine). */
export function DiscountStatusBadge({
  status,
  coupon = false,
  running,
}: {
  status: DiscountStatus;
  coupon?: boolean;
  /** Promotions: active but outside its days or hours right now. */
  running?: boolean;
}) {
  const waiting = status === "active" && running === false;
  return (
    <Badge variant="outline" className={cn("border-transparent", DISCOUNT_STATUS_CLASS[status])}>
      {status === "active" && (
        <span
          aria-hidden
          className={cn("size-1.5 rounded-full bg-current", !waiting && "animate-pulse motion-reduce:animate-none")}
        />
      )}
      {waiting ? "Fora do horário" : (coupon ? COUPON_STATUS_LABELS : DISCOUNT_STATUS_LABELS)[status]}
    </Badge>
  );
}
