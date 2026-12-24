import type { AnyPointCharge, PointBatchCharge } from "@react-menu/contracts";

/** What a machine charge is for: an order, or several of one customer (ADR 0031). */

/** Several "pagar depois" orders charged at once: each with what it owes. */
export type ChargeBatch = {
  customerName: string;
  orders: { id: string; number: number }[];
  total: number;
};

export const batchOf = (charge: PointBatchCharge): ChargeBatch => ({
  customerName: charge.customerName,
  orders: charge.orders,
  total: charge.amount,
});

/** "3 pedidos de Ana". */
export const batchLabel = ({ orders, customerName }: Pick<ChargeBatch, "orders" | "customerName">) =>
  `${orders.length} pedidos de ${customerName}`;

/** The ids of the orders a charge is for. */
export const ordersOf = (charge: AnyPointCharge) =>
  charge.order ? [charge.order.id] : charge.orders.map((order) => order.id);

/** The waiting charge is for exactly these orders. */
export const isForOrders = (charge: AnyPointCharge, ids: string[]) => {
  const charged = ordersOf(charge);
  return charged.length === ids.length && charged.every((id) => ids.includes(id));
};

/** Never reached the machine, as far as we know: sending it again is the same charge. */
export const isUnsent = (charge: AnyPointCharge) =>
  charge.statusDetail === "no_answer" || charge.statusDetail === "not_sent";

/**
 * The card went through, but the money wasn't needed (one of the orders was
 * received another way meanwhile): it pays nothing and goes back whole.
 */
export const isGoingBack = (charge: AnyPointCharge) =>
  charge.status === "refunded" || (charge.status === "approved" && charge.statusDetail === "not_needed");
