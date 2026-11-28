import AppException from '#exceptions/app_exception'
import OrderChannel from '#enums/order_channel'
import OrderStatus from '#enums/order_status'
import { brl } from '#helpers/money'
import type Order from '#models/order'

/**
 * Checks on an order that need nothing but the order: pure, they throw the
 * error the screen shows. `OrderService` runs them on the locked row.
 */

/**
 * A partner's order (ADR 0024) is paid only on the partner's machine, so
 * the money always reaches the store's account: no cash, no "pagar
 * depois", no items added at the counter.
 */
export function assertNotPartnerOrder(order: Pick<Order, 'partnerId'>) {
  if (order.partnerId) {
    throw new AppException(
      'Pedido de parceiro: ele é pago só na maquininha do parceiro.',
      409,
      'E_PARTNER_ORDER'
    )
  }
}

/** Items are added only while nothing of the order was made. */
export function assertInQueue(order: Pick<Order, 'status' | 'channel'>) {
  if (order.status === OrderStatus.RECEIVED) return
  const [message, code] =
    order.status === OrderStatus.PREPARING || order.status === OrderStatus.READY
      ? [
          'O pedido já entrou em preparo. Lance o que faltou como um pedido novo.',
          'E_ORDER_STARTED',
        ]
      : order.status === OrderStatus.CANCELLED
        ? ['Este pedido foi cancelado.', 'E_ORDER_CANCELLED']
        : order.status === OrderStatus.COMPLETED
          ? ['Este pedido já foi entregue.', 'E_ORDER_OVER']
          : order.channel === OrderChannel.POS
            ? [
                'Este pedido ainda espera o pagamento na maquininha. Receba-o antes de adicionar.',
                'E_ORDER_NOT_IN_QUEUE',
              ]
            : ['Este pedido ainda espera o pagamento online.', 'E_ORDER_NOT_IN_QUEUE']
  throw new AppException(message, 409, code)
}

/**
 * The amount the cashier confirmed must still be what is due: someone else
 * may have added items or received part of it meanwhile. Nothing is
 * recorded (the caller's transaction rolls back) and the screen shows the
 * new amount.
 */
export function assertExpected(due: number, expected: number | undefined) {
  if (expected === undefined || Math.abs(expected - due) < 0.005) return
  throw new AppException(
    `O valor a receber mudou para ${brl(due)}. Confira e confirme de novo.`,
    409,
    'E_AMOUNT_CHANGED',
    { amountDue: due }
  )
}

/** Who owes a "pagar depois" order: the phone, or the name when it has none. */
export const debtorOf = (order: Pick<Order, 'customerPhone' | 'customerName'>) =>
  order.customerPhone ?? `name:${order.customerName}`
