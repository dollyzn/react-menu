import PaymentAttemptStatus from '#enums/payment_attempt_status'
import type Order from '#models/order'
import type Payment from '#models/payment'

type Extra = {
  terminals: { terminalId: string; name: string }[]
  simulated: boolean
  resumed?: boolean
}

/** What the staff see of a machine charge for an order. */
export function pointChargeView(payment: Payment, order: Order, extra: Extra) {
  return {
    ...common(payment, extra),
    order: {
      id: order.id,
      number: order.number,
      // What this charge asks for: all of it, or what was added after it was paid.
      total: payment.amount,
      customerName: order.customerName,
    },
  }
}

/** The same for several orders (ADR 0031; `shares` loaded with their orders): `order` is null. */
export function pointBatchView(payment: Payment, extra: Extra) {
  return {
    ...common(payment, extra),
    order: null,
    customerName: payment.shares[0]?.order.customerName ?? '',
    orders: payment.shares.map(({ order, amount }) => ({
      id: order.id,
      number: order.number,
      amount,
    })),
  }
}

function common(payment: Payment, extra: Extra) {
  return {
    id: payment.id,
    status: payment.status,
    // One for several orders is saved before Mercado Pago has it (ADR 0031).
    statusDetail:
      payment.status === PaymentAttemptStatus.PENDING && !payment.gatewayPaymentId
        ? 'sending'
        : payment.statusDetail,
    terminalId: payment.pointTerminalId,
    amount: payment.amount,
    expiresAt: payment.expiresAt?.toISO() ?? null,
    createdAt: payment.createdAt.toISO(),
    /** "Simular" in the POS: the dev fake or the virtual machine (test credentials). */
    simulated: extra.simulated,
    terminalName:
      extra.terminals.find((terminal) => terminal.terminalId === payment.pointTerminalId)?.name ??
      null,
    /** This charge was already waiting: the screen picks it up again. */
    resumed: extra.resumed ?? false,
  }
}
