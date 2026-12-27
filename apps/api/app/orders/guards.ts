import AppException from '#exceptions/app_exception'
import OrderChannel from '#enums/order_channel'
import OrderStatus from '#enums/order_status'
import PaymentMethod from '#enums/payment_method'
import PaymentStatus from '#enums/payment_status'
import { brl } from '#helpers/money'
import { normalizeBrazilianPhone } from '#helpers/phone'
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

/** Orders received together belong to one customer. */
export function assertOneCustomer(orders: Pick<Order, 'customerPhone' | 'customerName'>[]) {
  if (new Set(orders.map(debtorOf)).size <= 1) return
  throw new AppException(
    'Escolha pedidos de um cliente só para receber juntos.',
    422,
    'E_MIXED_CUSTOMERS'
  )
}

/** The phone typed for an order: digits with the country code, null when left empty. */
export function customerPhone(raw?: string | null) {
  if (!raw) return null
  const phone = normalizeBrazilianPhone(raw)
  if (!phone) throw new AppException('Telefone inválido. Use DDD + número.', 422, 'E_INVALID_PHONE')
  return phone
}

/**
 * The counter drops (instead of a manager cancelling) only a POS order that
 * never reached the kitchen nor took any money: its card was refused on the
 * machine. Online orders wait for the customer's Pix or card, and partners
 * drop their own.
 */
export function assertDiscardable(order: Pick<Order, 'channel' | 'status' | 'amountPaid'>) {
  if (
    order.channel === OrderChannel.POS &&
    order.status === OrderStatus.PENDING_PAYMENT &&
    order.amountPaid <= 0
  ) {
    return
  }
  throw new AppException(
    order.amountPaid > 0
      ? 'Este pedido já foi pago. Só um gerente pode cancelá-lo.'
      : order.channel === OrderChannel.PARTNER
        ? 'Pedido de parceiro: quem descarta é o próprio parceiro, ou um gerente.'
        : order.channel !== OrderChannel.POS
          ? 'Pedido online aguardando o pagamento do cliente. Só um gerente pode cancelá-lo.'
          : 'Este pedido já foi para a cozinha. Só um gerente pode cancelá-lo.',
    403,
    'E_NOT_DISCARDABLE'
  )
}

/**
 * "Pagar depois" on an order already sent: not cancelled, not paid, and in
 * the kitchen's flow (one waiting for its online payment or the card machine
 * isn't), unless it is already "pagar depois" (correcting who to charge).
 */
export function assertCanPayLater(order: Pick<Order, 'status' | 'paymentStatus' | 'payLaterAt'>) {
  if (order.status === OrderStatus.CANCELLED) {
    throw new AppException('Este pedido foi cancelado.', 409, 'E_ORDER_CANCELLED')
  }
  if (order.paymentStatus === PaymentStatus.PAID) {
    throw new AppException('Este pedido já está pago.', 409, 'E_ALREADY_PAID')
  }
  if (!order.payLaterAt && order.status === OrderStatus.PENDING_PAYMENT) {
    throw new AppException(
      'Este pedido ainda espera o pagamento. Ele não pode ficar para pagar depois.',
      409,
      'E_ORDER_NOT_IN_QUEUE'
    )
  }
}

/** Only orders marked "pagar depois" are received together. */
export function assertPayLater(order: Pick<Order, 'payLaterAt'>) {
  if (order.payLaterAt) return
  throw new AppException(
    'Só pedidos marcados como “Pagar depois” são recebidos juntos.',
    422,
    'E_NOT_PAY_LATER'
  )
}

/** Paid already: receiving again would charge the customer twice. */
export const alreadyPaid = () =>
  new AppException(
    'Este pedido já foi pago. Confira antes de receber de novo.',
    409,
    'E_ALREADY_PAID'
  )

/** Refused while the order waits on the machine with others (ADR 0031): that charge is all or nothing. */
export const inBatchCharge = (order: Pick<Order, 'number'>) =>
  new AppException(
    `O pedido #${order.number} está numa cobrança de vários pedidos na maquininha. Termine ou cancele essa cobrança antes.`,
    409,
    'E_CHARGE_WAITING'
  )

/**
 * Several orders on one card machine charge (ADR 0031): only ones handed
 * over. Mercado Pago gives a machine charge back whole, never in part, and
 * an order handed over can't be cancelled nor change its total.
 */
export function assertChargeableTogether(
  order: Pick<Order, 'number' | 'status' | 'paymentStatus' | 'payLaterAt' | 'partnerId'>
) {
  assertNotPartnerOrder(order)
  assertPayLater(order)
  if (order.paymentStatus === PaymentStatus.PAID) {
    throw new AppException(`O pedido #${order.number} já está pago.`, 409, 'E_ALREADY_PAID')
  }
  if (order.status !== OrderStatus.COMPLETED) {
    throw new AppException(
      `O pedido #${order.number} ainda não foi entregue. Na maquininha, só pedidos já entregues são cobrados juntos.`,
      409,
      'E_NOT_DELIVERED'
    )
  }
}

/** Who pays later must be reachable: the phone is required. */
export function assertPayLaterPhone(phone: string | null): asserts phone is string {
  if (!phone) {
    throw new AppException('Informe o telefone de quem vai pagar depois.', 422, 'E_PHONE_REQUIRED')
  }
}

/**
 * "Avise quando ficar pronto" until the order is handed over or cancelled.
 * A ready one still takes it: it may go back to the kitchen and be ready
 * again, and the browser subscribes again when its installation ID changes.
 */
export function assertNotOver(order: Pick<Order, 'status'>) {
  if (order.status === OrderStatus.COMPLETED || order.status === OrderStatus.CANCELLED) {
    throw new AppException('Este pedido já foi encerrado.', 409, 'E_ORDER_OVER')
  }
}

/**
 * A discount or a surcharge by hand on the board (ADR 0029) goes in before
 * anything is received: an order paid (in part, or approved online) would need a refund
 * instead. Online payments (Pix, card) take the total of their attempt, so
 * only orders paid at the counter take one.
 */
export function assertDiscountable(
  order: Pick<Order, 'status' | 'paymentStatus' | 'paymentMethod' | 'amountPaid'>,
  what: 'desconto' | 'adicional' = 'desconto'
) {
  if (order.status === OrderStatus.CANCELLED) {
    throw new AppException('Este pedido foi cancelado.', 409, 'E_ORDER_CANCELLED')
  }
  if (order.status === OrderStatus.COMPLETED) {
    throw new AppException('Este pedido já foi entregue.', 409, 'E_ORDER_OVER')
  }
  if (order.amountPaid > 0 || order.paymentStatus === PaymentStatus.PAID) {
    throw new AppException(
      `Este pedido já tem pagamento: o ${what} entra antes de receber.`,
      409,
      'E_ALREADY_PAID'
    )
  }
  if (order.paymentMethod !== PaymentMethod.COUNTER) {
    throw new AppException(
      `Pedido pago online: o ${what} não muda o valor da cobrança.`,
      409,
      'E_NOT_DISCOUNTABLE'
    )
  }
}
