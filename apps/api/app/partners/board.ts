import type { DateTime } from 'luxon'
import type { PartnerOrderStage } from '@react-menu/contracts'
import OrderStatus from '#enums/order_status'
import PaymentStatus from '#enums/payment_status'
import type { PartnerCancelOption } from '#partners/cancel_policy'

/** Where a partner's order is, for the partner's board. */
export function partnerStage(order: {
  status: OrderStatus
  partnerDeliveredAt: DateTime | null
}): PartnerOrderStage {
  switch (order.status) {
    case OrderStatus.PENDING_PAYMENT:
      return 'awaiting_payment'
    case OrderStatus.RECEIVED:
    case OrderStatus.PREPARING:
      return 'in_kitchen'
    case OrderStatus.READY:
      return 'ready'
    case OrderStatus.COMPLETED:
      return order.partnerDeliveredAt ? 'delivered' : 'with_partner'
    case OrderStatus.CANCELLED:
      return 'cancelled'
  }
}

/**
 * What the partner's board offers on an order: cancel it (within the window,
 * not while its charge waits on the machine), ask a manager to (past it, once),
 * charge it (unpaid, waiting for the machine) and hand it to the customer
 * (after the store handed it over).
 */
export function partnerActions(
  order: {
    status: OrderStatus
    paymentStatus: PaymentStatus
    amountDue: number
    partnerDeliveredAt: DateTime | null
  },
  cancel: { option: PartnerCancelOption; chargeWaiting: boolean; requestPending: boolean }
) {
  return {
    cancel: cancel.option === 'cancel' && !cancel.chargeWaiting,
    requestCancel: cancel.option === 'request' && !cancel.requestPending,
    charge:
      order.status === OrderStatus.PENDING_PAYMENT &&
      order.paymentStatus !== PaymentStatus.PAID &&
      order.amountDue > 0,
    deliver: order.status === OrderStatus.COMPLETED && !order.partnerDeliveredAt,
  }
}
