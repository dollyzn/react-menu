import type Order from '#models/order'
import type Payment from '#models/payment'
import type User from '#models/user'

/** Only the name of the people on an order leaves the API. */
const person = (user?: Pick<User, 'id' | 'name'> | null) =>
  user ? { id: user.id, name: user.name } : null

/** A "pagar depois" order in the managers' lists, with who sent it that way. */
export function payLaterOrder(order: Order) {
  return { ...order.serialize(), payLaterBy: person(order.payLaterBy) }
}

/**
 * The staff's order detail: the status history with who did it, every
 * amount received and the payment attempts. Needs `history` (with `user`),
 * `paidBy`, `manualDiscountBy`, `surchargeBy` and `receipts` (with `receivedBy`) loaded.
 */
export function staffOrderDetail(order: Order, payments: Payment[], refundPending: boolean) {
  return {
    ...order.serialize(),
    payments: payments.map((payment) => ({
      method: payment.method,
      status: payment.status,
      statusDetail: payment.statusDetail,
      amount: payment.amount,
      fee: payment.fee,
      createdAt: payment.createdAt.toISO(),
    })),
    /** Paid online and cancelled, but the money hasn't gone back yet. */
    refundPending,
    paidBy: person(order.paidBy),
    /** Who gave the discount by hand (ADR 0029). */
    manualDiscountBy: person(order.manualDiscountBy),
    /** Who added the surcharge. */
    surchargeBy: person(order.surchargeBy),
    receipts: order.receipts.map((receipt) => ({
      amount: receipt.amount,
      fee: receipt.fee,
      paymentMethod: receipt.paymentMethod,
      counterMethod: receipt.counterMethod,
      receivedAt: receipt.receivedAt.toISO(),
      receivedBy: person(receipt.receivedBy),
    })),
    history: order.history.map((entry) => ({
      fromStatus: entry.fromStatus,
      toStatus: entry.toStatus,
      createdAt: entry.createdAt.toISO(),
      user: person(entry.user),
    })),
  }
}
