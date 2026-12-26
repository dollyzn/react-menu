import type { OrderStatus, PublicOrder } from "@react-menu/contracts";

/** When the order last reached a status, if it did. */
export const reachedAt = (order: PublicOrder, status: OrderStatus) =>
  order.timeline.findLast((entry) => entry.status === status)?.at;
