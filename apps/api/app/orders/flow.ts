import AppException from '#exceptions/app_exception'
import type CounterPaymentMethod from '#enums/counter_payment_method'
import OrderChannel from '#enums/order_channel'
import type PaymentMethod from '#enums/payment_method'
import { isOnlinePayment } from '#enums/payment_method'
import { assertPayLaterPhone } from '#orders/guards'

/** What decides where a new order goes (`OrderService.create`'s input). */
export type FlowInput = {
  channel: OrderChannel
  paymentMethod: PaymentMethod
  counterMethod?: CounterPaymentMethod | null
  payOnMachine?: boolean
  payLater?: boolean
  whatsappOptIn?: boolean
}

/**
 * Where a new order goes, from how it was sent and paid:
 * - `payLater`: a POS order handed over unpaid ("Pagar depois", fiado);
 *   only when nothing was received nor sent to the machine, and with a phone.
 * - `entersKitchen`: paid at the counter, to receive later or "pagar
 *   depois" go to the kitchen at once. Online payments wait for approval,
 *   and so does a POS order charged on the machine when the store says so
 *   (`pointKitchenAfterPayment`); a partner's order always waits for the
 *   partner's machine (ADR 0024).
 * - `whatsappOptIn`: only online customers ask for notices, with a phone.
 *
 * Online orders need a phone to be followed. A free order (`free`) is paid
 * as placed and goes to the kitchen, whatever way it was to be paid.
 */
export function orderFlow(
  input: FlowInput,
  store: { pointKitchenAfterPayment: boolean },
  phone: string | null,
  /** Nothing to pay (discounts took it all, ADR 0029): paid as placed, to the kitchen at once. */
  free = false
) {
  const pos = input.channel === OrderChannel.POS
  const payLater =
    pos && !free && Boolean(input.payLater) && !input.counterMethod && !input.payOnMachine
  if (payLater) assertPayLaterPhone(phone)
  if (input.channel === OrderChannel.ONLINE && !phone) {
    throw new AppException('Informe um telefone para acompanhar o pedido.', 422, 'E_INVALID_PHONE')
  }
  const waitsForMachine =
    pos && Boolean(input.payOnMachine) && !input.counterMethod && store.pointKitchenAfterPayment
  return {
    payLater,
    entersKitchen:
      free ||
      (!isOnlinePayment(input.paymentMethod) &&
        !waitsForMachine &&
        input.channel !== OrderChannel.PARTNER),
    whatsappOptIn: input.channel === OrderChannel.ONLINE && Boolean(input.whatsappOptIn && phone),
  }
}
