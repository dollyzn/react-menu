import { createHash, randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { Infer } from '@vinejs/vine/types'
import { DateTime } from 'luxon'
import env from '#start/env'
import AppException from '#exceptions/app_exception'
import OrderStatus from '#enums/order_status'
import PaymentAttemptStatus from '#enums/payment_attempt_status'
import PaymentMethod from '#enums/payment_method'
import Order from '#models/order'
import Payment from '#models/payment'
import PointTerminal from '#models/point_terminal'
import type Store from '#models/store'
import { assertInstallments } from '#payments/checkout'
import { fakePaymentsEnabled } from '#payments/fake_gateway'
import MercadoPagoClient, { type MercadoPagoOrder } from '#payments/mercado_pago_client'
import {
  SANDBOX_TERMINAL,
  assertChargeable,
  describeTerminal,
  pickTerminal,
  pointReference,
  type MercadoPagoTerminal,
  type PointOrderInput,
  type PointPaymentType,
} from '#payments/point'
import PayLaterService from '#services/pay_later_service'
import PaymentService from '#services/payment_service'
import type { pointSettingsValidator } from '#validators/point'

/** How long a charge waits on the machine before Mercado Pago drops it. */
const CHARGE_TTL_MINUTES = 10

/** Development only: one pretend machine, approved from the POS. */
const FAKE_TERMINAL_ID = 'FAKE_POINT__TESTE'
/** Mercado Pago test credentials: the virtual machine (never in production). */
const sandboxEnabled = () =>
  env.get('NODE_ENV') !== 'production' && env.get('MERCADO_PAGO_POINT_SANDBOX') === true

export type PointChargeInput = {
  terminalId?: string
  /**
   * Always set: the machine is told how to charge, so the store's types and
   * installment limit hold (left open, it would offer everything).
   */
  paymentType: PointPaymentType
  installments?: number
  idempotencyKey?: string
}

/**
 * The id of a charge for several orders comes from the request's key, so a
 * retry finds the attempt already saved (as a version 8 UUID).
 */
function batchPaymentId(storeId: string, idempotencyKey: string) {
  const hex = createHash('sha256').update(`${storeId}|${idempotencyKey}`).digest('hex')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-')
}

/** The charge (its `shares` loaded) is for exactly these orders. */
const sameOrders = (payment: Payment, orderIds: string[]) =>
  payment.shares.length === orderIds.length &&
  payment.shares.every((share) => orderIds.includes(share.orderId))

/**
 * Mercado Pago Point (ADR 0020): the store's card machines, charged from
 * the POS on the same Orders API and account as the online checkout. The
 * charge waits on the machine; the "order" webhook (or a check from the POS)
 * settles it like any other attempt.
 */
@inject()
export default class PointService {
  constructor(
    private client: MercadoPagoClient,
    private payments: PaymentService,
    private payLater: PayLaterService
  ) {}

  /** Charging on a machine is possible: Mercado Pago set up (or the dev fake). */
  available(store: Store) {
    return Boolean(store.mercadoPagoAccessToken) || fakePaymentsEnabled()
  }

  /** The store's own machines on, as the POS reads them (no call to Mercado Pago). */
  async posConfig(store: Store) {
    const terminals = await this.enabledTerminals(store, { partnerId: null })
    return {
      available: this.available(store),
      terminals: terminals.map(({ terminalId, name }) => ({ id: terminalId, name })),
      paymentTypes: store.pointPaymentTypes,
      maxInstallments: store.pointMaxInstallments,
      printTicket: store.pointPrintTicket,
      kitchenAfterPayment: store.pointKitchenAfterPayment,
    }
  }

  /** How the store's machines charge (managers); answers the POS's config. */
  async updateSettings(store: Store, data: Infer<typeof pointSettingsValidator>) {
    store.merge({
      pointPaymentTypes: data.paymentTypes,
      pointMaxInstallments: data.maxInstallments,
      pointPrintTicket: data.printTicket,
      ...(data.kitchenAfterPayment !== undefined && {
        pointKitchenAfterPayment: data.kitchenAfterPayment,
      }),
    })
    await store.save()
    return await this.posConfig(store)
  }

  /** The account's machines, with the ones this store charges from. */
  async terminals(store: Store) {
    const enabled = await PointTerminal.query().where('storeId', store.id).orderBy('name')
    const listed: MercadoPagoTerminal[] = store.mercadoPagoAccessToken
      ? await this.client.listTerminals(store.mercadoPagoAccessToken)
      : fakePaymentsEnabled()
        ? [{ id: FAKE_TERMINAL_ID, operating_mode: 'PDV' }]
        : []
    if (
      store.mercadoPagoAccessToken &&
      sandboxEnabled() &&
      !listed.some((terminal) => terminal.id === SANDBOX_TERMINAL)
    ) {
      listed.push({ id: SANDBOX_TERMINAL, operating_mode: 'PDV' })
    }
    const byId = new Map(enabled.map((terminal) => [terminal.terminalId, terminal]))
    return listed.map((terminal) => {
      const mine = byId.get(terminal.id)
      return {
        id: terminal.id,
        ...describeTerminal(terminal.id),
        operatingMode: terminal.operating_mode ?? 'UNDEFINED',
        posId: terminal.pos_id ?? null,
        enabled: Boolean(mine),
        name: mine?.name ?? null,
        /** Lent to this partner (ADR 0024); null: the store's own. */
        partnerId: mine?.partnerId ?? null,
      }
    })
  }

  /**
   * Machines on in this store (no call to Mercado Pago). `owner`: only the
   * store's own (`partnerId: null`, the POS) or one partner's (ADR 0024).
   */
  async enabledTerminals(store: Store, owner?: { partnerId: string | null }) {
    return await PointTerminal.query()
      .where('storeId', store.id)
      .if(owner, (query) =>
        owner!.partnerId ? query.where('partnerId', owner!.partnerId) : query.whereNull('partnerId')
      )
      .orderBy('name')
  }

  /** Lends a machine to a partner (only they charge on it) or gives it back to the store. */
  async assignTerminal(store: Store, terminalId: string, partnerId: string | null) {
    const terminal = await PointTerminal.query().where({ storeId: store.id, terminalId }).first()
    if (!terminal) {
      throw new AppException('Ative a maquininha nesta loja antes de emprestá-la.', 404)
    }
    if (partnerId) {
      const partner = await db
        .from('store_partners')
        .where({ id: partnerId, store_id: store.id })
        .first()
      if (!partner) throw new AppException('Parceiro não encontrado nesta loja.', 404)
    }
    // A charge waiting on it belongs to its current owner: finish it first.
    const waiting = await Payment.waitingOnTerminal(store.id, terminalId)
    if (waiting && terminal.partnerId !== partnerId) {
      throw new AppException(
        `A maquininha ${terminal.name} está com uma cobrança em aberto. Termine ou cancele antes.`,
        409,
        'E_TERMINAL_BUSY'
      )
    }
    terminal.partnerId = partnerId
    await terminal.save()
    return terminal
  }

  /**
   * Turns a machine on for this store and puts it in PDV mode (charges
   * come from the system). The machine must be restarted afterwards.
   */
  async enable(store: Store, terminalId: string, name: string) {
    const listed = await this.terminals(store)
    if (!listed.some((terminal) => terminal.id === terminalId)) {
      throw new AppException('Maquininha não encontrada nesta conta do Mercado Pago.', 404)
    }
    // The virtual machine has no mode to set.
    if (store.mercadoPagoAccessToken && terminalId !== SANDBOX_TERMINAL) {
      await this.client.setTerminalMode(store.mercadoPagoAccessToken, terminalId, 'PDV')
    }
    const terminal = await PointTerminal.updateOrCreate(
      { storeId: store.id, terminalId },
      { storeId: store.id, terminalId, name }
    )
    return terminal
  }

  /** Stops charging on it here; back to taking typed amounts on the machine. */
  async disable(store: Store, terminalId: string) {
    const terminal = await PointTerminal.query()
      .where({ storeId: store.id, terminalId })
      .firstOrFail()
    if (store.mercadoPagoAccessToken && terminalId !== SANDBOX_TERMINAL) {
      await this.client.setTerminalMode(store.mercadoPagoAccessToken, terminalId, 'STANDALONE')
    }
    await terminal.delete()
  }

  /**
   * Sends the order's amount to a machine. An order with a charge still
   * waiting gets that charge back (`resumed`): closing the POS dialog never
   * loses it. A machine busy with another order's charge refuses a second.
   */
  async charge(
    order: Order,
    store: Store,
    input: PointChargeInput
  ): Promise<{ payment: Payment; resumed: boolean }> {
    assertChargeable(order)
    const mine = await this.pending(order)
    if (mine && (await this.stillPending(mine.orderId ? order : null, store, mine))) {
      // With other orders in one charge (ADR 0031): it isn't this order's to pick up.
      if (!mine.orderId) {
        throw new AppException(
          `O pedido #${order.number} está numa cobrança de vários pedidos na maquininha. Termine ou cancele essa cobrança antes.`,
          409,
          'E_CHARGE_WAITING'
        )
      }
      await this.assertNotInBatch(order, store, mine)
      return { payment: mine, resumed: true }
    }
    if (mine && !mine.orderId) await order.refresh()
    // Reading that charge may have just found it paid (settle updates `order`).
    assertChargeable(order)
    // Held from the kitchen until paid ("Cozinha só depois do pagamento"):
    // its stock isn't taken yet, so it is checked before the customer pays.
    if (order.status === OrderStatus.PENDING_PAYMENT) {
      await this.payments.assertStillInStock(order, store)
    }
    const installments = this.installmentsOf(store, input)

    // The order says which machines: a partner's order on the partner's
    // machines, the store's orders on the store's own (ADR 0024).
    const terminal = pickTerminal(
      await this.enabledTerminals(store, { partnerId: order.partnerId }),
      input.terminalId,
      Boolean(order.partnerId)
    )

    await this.assertTerminalFree(store, terminal)

    // The same key (a retry after a lost answer) sends the very same charge.
    const idempotencyKey = input.idempotencyKey ?? randomUUID()
    const attempt = createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 8)
    const result = store.mercadoPagoAccessToken
      ? await this.client.createPointOrder(
          store.mercadoPagoAccessToken,
          this.chargeBody(store, terminal.terminalId, input.paymentType, installments, {
            reference: pointReference(order.id, attempt),
            description: `Pedido #${order.number}`,
            // What is still to receive: all of it, or what was added after it was paid.
            amount: order.amountDue,
          }),
          idempotencyKey
        )
      : this.fakeCharge(order.id, attempt)

    const gateway = store.mercadoPagoAccessToken ? 'mercado_pago' : 'fake'
    const existing = await Payment.query().where({ gateway, gatewayPaymentId: result.id }).first()
    if (existing) {
      await this.assertNotInBatch(order, store, existing)
      return { payment: existing, resumed: true }
    }
    const payment = await Payment.create({
      orderId: order.id,
      storeId: store.id,
      gateway,
      method: PaymentMethod.POINT,
      gatewayPaymentId: result.id,
      status: PaymentAttemptStatus.PENDING,
      statusDetail: result.status_detail ?? 'created',
      amount: order.amountDue,
      pointTerminalId: terminal.terminalId,
      expiresAt: DateTime.now().plus({ minutes: CHARGE_TTL_MINUTES }),
    })
    // Mercado Pago drops it when its time is up; read it then, in case no
    // webhook told us how it ended.
    const { default: SettlePointCharge } = await import('#jobs/settle_point_charge')
    await SettlePointCharge.scheduleFor(payment)
    await this.assertNotInBatch(order, store, payment)
    return { payment, resumed: false }
  }

  /**
   * A charge for several orders may have taken this one while Mercado Pago
   * answered (ADR 0031). Read under the order's lock, now that this charge is
   * saved: whichever came second sees the other. This one is taken back.
   */
  private async assertNotInBatch(order: Order, store: Store, payment: Payment) {
    const batch = await db.transaction(async (trx) => {
      await trx.from('orders').where('id', order.id).forUpdate().select('id').first()
      return await Payment.waitingInBatch(order.id, trx)
    })
    if (!batch) return
    // Already on the machine's screen: only there can it be cancelled.
    await this.cancel(store, payment)
    throw new AppException(
      `O pedido #${order.number} está numa cobrança de vários pedidos na maquininha. Termine ou cancele essa cobrança antes.`,
      409,
      'E_CHARGE_WAITING'
    )
  }

  /**
   * One charge for several "pagar depois" orders of a customer (ADR 0031).
   * They are held and the attempt saved before it is sent, so no answer lost
   * on the way leaves a charge we don't know: its webhook finds it by the
   * reference, and a retry with the same key sends the very same charge.
   * `amount` is the total on screen.
   */
  async chargeTogether(
    store: Store,
    orderIds: string[],
    amount: number,
    input: PointChargeInput
  ): Promise<{ payment: Payment; resumed: boolean }> {
    const orders = await this.payLater.ordersIn(store.id, orderIds)
    const id = batchPaymentId(store.id, input.idempotencyKey ?? randomUUID())
    const earlier = await Payment.query().where({ id, storeId: store.id }).preload('shares').first()
    if (earlier && !sameOrders(earlier, orderIds)) {
      throw new AppException(
        'Esta Idempotency-Key já foi usada com outros dados.',
        422,
        'E_IDEMPOTENCY_KEY_REUSED'
      )
    }
    if (earlier?.gatewayPaymentId) {
      // Best effort: Mercado Pago has it, and the screen follows it from here.
      await this.check(null, store, earlier).catch((error) =>
        logger.warn({ err: error, paymentId: id }, 'could not read a charge sent before')
      )
      return { payment: earlier, resumed: true }
    }

    for (const order of orders) {
      const waiting = await this.pending(order)
      if (!waiting || waiting.id === id) continue
      if (!(await this.stillPending(waiting.orderId ? order : null, store, waiting))) continue
      await waiting.load('shares')
      if (sameOrders(waiting, orderIds)) return { payment: waiting, resumed: true }
      // `hold` refuses it, on the locked rows.
      break
    }

    const installments = this.installmentsOf(store, input)
    const terminal = pickTerminal(
      await this.enabledTerminals(store, { partnerId: null }),
      input.terminalId,
      false
    )
    await this.assertTerminalFree(store, terminal, id)
    if (!store.mercadoPagoAccessToken && !fakePaymentsEnabled()) {
      throw new AppException('Maquininha indisponível nesta loja.', 422)
    }

    const payment = earlier ?? new Payment()
    payment.merge({
      id,
      orderId: null,
      storeId: store.id,
      gateway: store.mercadoPagoAccessToken ? 'mercado_pago' : 'fake',
      method: PaymentMethod.POINT,
      status: PaymentAttemptStatus.PENDING,
      statusDetail: 'created',
      pointTerminalId: terminal.terminalId,
      expiresAt: DateTime.now().plus({ minutes: CHARGE_TTL_MINUTES }),
    })
    await this.payLater.hold(orders, payment, amount)

    try {
      const { default: SettlePointCharge } = await import('#jobs/settle_point_charge')
      await SettlePointCharge.scheduleFor(payment)
      const result = store.mercadoPagoAccessToken
        ? await this.client.createPointOrder(
            store.mercadoPagoAccessToken,
            this.chargeBody(store, terminal.terminalId, input.paymentType, installments, {
              reference: pointReference(id, 'lote'),
              description: `Pedidos ${orders.map((order) => `#${order.number}`).join(', ')}`,
              amount: payment.amount,
            }),
            id
          )
        : this.fakeCharge(id, 'lote')
      // Only the id: the webhook may already have said how it ended.
      payment.gatewayPaymentId = result.id
      await payment.save()
    } catch (error) {
      // Refused, or no answer: the orders are free again. If Mercado Pago did
      // take it, a retry with the same key or the webhook brings it back.
      const unanswered =
        error instanceof AppException && error.code === 'E_PAYMENT_PROVIDER_UNAVAILABLE'
      await Payment.query()
        .where({ id, status: PaymentAttemptStatus.PENDING })
        .whereNull('gatewayPaymentId')
        .update({
          status: PaymentAttemptStatus.REJECTED,
          statusDetail: unanswered ? 'no_answer' : 'not_sent',
        })
      throw error
    }
    return { payment, resumed: false }
  }

  /** Installments for this charge, once the store's payment types and limit allow it. */
  private installmentsOf(store: Store, input: PointChargeInput) {
    if (!store.pointPaymentTypes.includes(input.paymentType)) {
      throw new AppException('Esta forma de pagamento não está ativa na maquininha.', 422)
    }
    const installments = input.paymentType === 'credit_card' ? (input.installments ?? 1) : 1
    assertInstallments(installments, store.pointMaxInstallments, 'machine')
    return installments
  }

  /** The machine takes one charge at a time (Mercado Pago refuses a second). */
  private async assertTerminalFree(
    store: Store,
    terminal: { terminalId: string; name: string },
    except?: string
  ) {
    const busy = await Payment.waitingOnTerminal(store.id, terminal.terminalId)
    if (!busy || busy.id === except) return
    if (busy.orderId) await busy.load('order')
    if (!(await this.stillPending(busy.orderId ? busy.order : null, store, busy))) return
    if (!busy.orderId) {
      throw new AppException(
        `A maquininha ${terminal.name} está com uma cobrança de vários pedidos em aberto. Termine ou cancele essa cobrança antes.`,
        409,
        'E_TERMINAL_BUSY'
      )
    }
    throw new AppException(
      `A maquininha ${terminal.name} está com a cobrança do pedido #${busy.order.number} em aberto. Termine ou cancele essa cobrança antes.`,
      409,
      'E_TERMINAL_BUSY',
      { orderId: busy.orderId, orderNumber: busy.order.number, paymentId: busy.id }
    )
  }

  /** What Mercado Pago gets: how much, on which machine and how it charges. */
  private chargeBody(
    store: Store,
    terminalId: string,
    paymentType: PointPaymentType,
    installments: number,
    charge: { reference: string; description: string; amount: number }
  ): PointOrderInput {
    return {
      type: 'point',
      external_reference: charge.reference,
      expiration_time: `PT${CHARGE_TTL_MINUTES}M`,
      description: `${charge.description} · ${store.name}`.slice(0, 150),
      transactions: { payments: [{ amount: charge.amount.toFixed(2) }] },
      config: {
        point: {
          terminal_id: terminalId,
          print_on_terminal: store.pointPrintTicket ? 'seller_ticket' : 'no_ticket',
        },
        payment_method: {
          default_type: paymentType,
          ...(paymentType === 'credit_card' && {
            default_installments: installments,
            installments_cost: 'seller' as const,
          }),
        },
      },
    }
  }

  /**
   * The charge's time is up (or nearly): read it from Mercado Pago once more;
   * still waiting, it is over (the machine drops it too).
   */
  async settleExpired(payment: Payment) {
    // A charge for several that paid none: its refund is asked again, in case
    // the process stopped right after saying so (it is only made once).
    if (!payment.orderId && payment.status === PaymentAttemptStatus.APPROVED) {
      await this.payments.applyToBatch(payment, payment)
      return
    }
    if (payment.status !== PaymentAttemptStatus.PENDING) return
    await payment.load('store')
    const order = payment.orderId ? await Order.findOrFail(payment.orderId) : null
    await this.check(order, payment.store, payment)
    if (payment.status !== PaymentAttemptStatus.PENDING) return
    payment.status = PaymentAttemptStatus.EXPIRED
    payment.statusDetail = 'expired'
    await payment.save()
  }

  /**
   * The order was cancelled: its charge leaves the machine. One already on
   * the machine's screen can't be taken back from here (Point Pro); if the
   * customer pays it anyway, the cancelled order is refunded.
   */
  async cancelWaiting(order: Order, store: Store) {
    const waiting = await this.pending(order)
    // One with other orders isn't this order's to take back.
    if (!waiting?.orderId) return
    await this.cancel(store, waiting).catch(() => undefined)
  }

  /**
   * The store's charges waiting on a machine, oldest first (the POS shows
   * them so a closed dialog can be opened again). `check` asks Mercado Pago
   * about each one first.
   */
  async pendingCharges(
    store: Store,
    { check = false, partnerId = null }: { check?: boolean; partnerId?: string | null } = {}
  ) {
    const charges = await Payment.query()
      .where({
        storeId: store.id,
        method: PaymentMethod.POINT,
        status: PaymentAttemptStatus.PENDING,
      })
      .where('expiresAt', '>', DateTime.now().toSQL()!)
      // The store's POS sees its own orders' charges, the ones for several too
      // (ADR 0031: never a partner's); a partner, theirs (ADR 0024).
      .where((query) => {
        query.whereHas('order', (orders) =>
          partnerId ? orders.where('partner_id', partnerId) : orders.whereNull('partner_id')
        )
        if (!partnerId) query.orWhereNull('orderId')
      })
      .preload('order')
      .preload('shares', (shares) => shares.orderBy('id').preload('order'))
      .orderBy('createdAt', 'asc')
    if (!check) return charges
    const open: Payment[] = []
    for (const charge of charges) {
      const order = charge.orderId ? charge.order : null
      if (await this.stillPending(order, store, charge)) open.push(charge)
    }
    return open
  }

  /** One of the store's charges for several orders, with them. */
  async findBatch(store: Store, paymentId: string) {
    return await Payment.query()
      .where({ id: paymentId, storeId: store.id, method: PaymentMethod.POINT })
      .whereNull('orderId')
      .preload('shares', (shares) => shares.orderBy('id').preload('order'))
      .firstOrFail()
  }

  /** Read again from Mercado Pago: a charge settled without a webhook frees the machine. */
  private async stillPending(order: Order | null, store: Store, payment: Payment) {
    await this.check(order, store, payment)
    return payment.status === PaymentAttemptStatus.PENDING
  }

  /** The order's charge still waiting on a machine, if any. */
  async pending(order: Order) {
    return await Payment.waitingOnMachine(order.id)
  }

  /** One of the order's machine charges (the POS follows it). */
  async find(order: Order, paymentId: string) {
    return await Payment.query()
      .where({ id: paymentId, orderId: order.id, method: PaymentMethod.POINT })
      .firstOrFail()
  }

  /**
   * Reads the charge from Mercado Pago now (the POS asks while it waits, in
   * case the webhook is slow or can't reach this server).
   */
  async check(order: Order | null, store: Store, payment: Payment) {
    // The dev fake's charges change only through "Simular".
    if (payment.gateway !== 'fake') await this.payments.refresh(order, store, payment)
    return payment
  }

  /** Takes a charge back before it is paid. */
  async cancel(store: Store, payment: Payment) {
    if (payment.status !== PaymentAttemptStatus.PENDING) return payment
    // No id yet: it is on its way to Mercado Pago (up to 10 s), with nothing
    // to cancel there. Older than that, the process died before the answer.
    if (!payment.gatewayPaymentId && payment.updatedAt > DateTime.now().minus({ minutes: 1 })) {
      throw new AppException(
        'A cobrança ainda está sendo enviada para a maquininha. Tente de novo em instantes.',
        409,
        'E_CHARGE_SENDING'
      )
    }
    if (
      payment.gateway === 'mercado_pago' &&
      store.mercadoPagoAccessToken &&
      payment.gatewayPaymentId
    ) {
      await this.client.cancelOrder(
        store.mercadoPagoAccessToken,
        payment.gatewayPaymentId,
        `cancel-${payment.gatewayPaymentId}`
      )
    }
    payment.status = PaymentAttemptStatus.EXPIRED
    payment.statusDetail = 'canceled_by_api'
    await payment.save()
    return payment
  }

  /** The POS may offer "Simular": the dev fake, or the virtual machine on test credentials. */
  simulatable(payment: Payment) {
    return (
      (payment.gateway === 'fake' && fakePaymentsEnabled()) ||
      (payment.pointTerminalId === SANDBOX_TERMINAL && sandboxEnabled())
    )
  }

  /**
   * Development: the machine approves (or refuses) the charge. The dev fake
   * settles it here; the virtual machine asks Mercado Pago to report the
   * result, which arrives like a real one (webhook, or the POS's check).
   */
  async simulate(order: Order | null, store: Store, payment: Payment, approve: boolean) {
    if (!this.simulatable(payment)) {
      throw new AppException('Simulação disponível só no modo de teste.', 404)
    }
    if (payment.gateway === 'mercado_pago') {
      if (payment.status !== PaymentAttemptStatus.PENDING) return payment
      await this.client.simulatePointEvent(
        store.mercadoPagoAccessToken!,
        payment.gatewayPaymentId!,
        approve
          ? {
              status: 'processed',
              payment_method_type: 'credit_card',
              payment_method_id: 'master',
              installments: 1,
              status_detail: 'accredited',
            }
          : { status: 'failed', status_detail: 'insufficient_amount' }
      )
      return payment
    }
    if (payment.status !== PaymentAttemptStatus.PENDING) return payment
    const result = {
      status: approve ? PaymentAttemptStatus.APPROVED : PaymentAttemptStatus.REJECTED,
      statusDetail: approve ? 'accredited' : 'rejected_other_reason',
    }
    if (!order) {
      await this.payments.applyToBatch(payment, result)
      return payment
    }
    await payment.merge(result).save()
    await this.payments.settle(order, payment)
    return payment
  }

  private fakeCharge(reference: string, attempt: string): MercadoPagoOrder {
    if (!fakePaymentsEnabled()) throw new AppException('Maquininha indisponível nesta loja.', 422)
    return { id: `fake-point-${reference}-${attempt}`, status: 'created', status_detail: 'created' }
  }
}
