import { randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import mail from '@adonisjs/mail/services/main'
import type { Infer } from '@vinejs/vine/types'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import OrderStatus from '#enums/order_status'
import PaymentAttemptStatus from '#enums/payment_attempt_status'
import PaymentMethod from '#enums/payment_method'
import PaymentStatus from '#enums/payment_status'
import Order from '#models/order'
import Payment from '#models/payment'
import OrderReceipt from '#models/order_receipt'
import SendOrderReceipt from '#jobs/send_order_receipt'
import OrderRefundNotification from '#mails/order_refund_notification'
import { formatMoney, storeBrand } from '#mails/layout'
import { orderEmailData } from '#mails/order_email_data'
import type Store from '#models/store'
import { addMoney, cardFee, cardTypeOf } from '#payments/card_fee'
import { assertAwaitingPayment, assertInstallments, chargeFor } from '#payments/checkout'
import FakeGateway, { fakePaymentsEnabled } from '#payments/fake_gateway'
import type { GatewayPayment, PaymentGateway } from '#payments/gateway'
import MercadoPagoClient, { isValidWebhookSignature } from '#payments/mercado_pago_client'
import MercadoPagoGateway from '#payments/mercado_pago_gateway'
import type { paymentSettingsValidator } from '#validators/payment'
import OrderService from '#services/order_service'
import InventoryService from '#services/inventory_service'
import PayLaterService from '#services/pay_later_service'

/** Pix QR codes are valid for 30 minutes (Mercado Pago's minimum). */
const PIX_TTL_MINUTES = 30
/** Mercado Pago's limit for the payer to finish a 3-D Secure challenge. */
const CHALLENGE_TTL_MINUTES = 40
/** A card charge priced with another card type's fee: it goes back (see giveBackMispriced). */
const MISPRICED = 'card_type_mismatch'

type WebhookInput = {
  type: string | undefined
  dataId: string | undefined
  signature: string | undefined
  requestId: string | undefined
}

export type PayInput = {
  method: PaymentMethod
  payer: { email: string }
  card?: {
    token: string
    installments: number
    paymentMethodId: string
    /** credit_card or debit_card: sets the card fee when the store passes it on. */
    paymentTypeId?: string
    issuerId?: string
    identification?: { type: string; number: string }
  }
  /** What the customer saw to pay (order plus card fee): refused when it changed. */
  amount?: number
  idempotencyKey?: string
}

const methodUnavailable = () =>
  new AppException(
    'Esta forma de pagamento não está disponível.',
    422,
    'E_PAYMENT_METHOD_UNAVAILABLE'
  )

/**
 * In-app checkout (ADR 0015). Orders are paid on their tracking page with
 * the methods the store's gateway offers (Pix, card); each try is a Payment.
 */

@inject()
export default class PaymentService {
  constructor(
    private client: MercadoPagoClient,
    private orders: OrderService,
    private inventory: InventoryService,
    private payLater: PayLaterService
  ) {}

  /** The store's gateway: its Mercado Pago account, or the dev fake. */
  gatewayFor(store: Store): PaymentGateway | null {
    if (store.mercadoPagoAccessToken) return new MercadoPagoGateway(this.client, store)
    if (fakePaymentsEnabled()) return new FakeGateway()
    return null
  }

  /**
   * The gateway that took an attempt (the dev fake's stay with it), or the
   * store's for one with no attempt row (legacy Checkout Pro).
   */
  private gatewayOf(payment: Payment | undefined, store: Store) {
    return payment?.gateway === 'fake' ? new FakeGateway() : this.gatewayFor(store)
  }

  /**
   * The store's Mercado Pago settings (managers): credentials, installments
   * and the card fee passed on. A null credential clears it.
   */
  async updateSettings(store: Store, data: Infer<typeof paymentSettingsValidator>) {
    store.merge(data)
    await store.save()
    return {
      mercadoPagoEnabled: store.mercadoPagoEnabled,
      mercadoPagoPublicKey: store.mercadoPagoPublicKey,
      maxInstallments: store.maxInstallments,
      cardFeeEnabled: store.cardFeeEnabled,
      cardCreditFeePercent: store.cardCreditFeePercent,
      cardDebitFeePercent: store.cardDebitFeePercent,
    }
  }

  /** Methods a customer can pick for a new order, in display order. */
  checkoutMethods(store: Store): PaymentMethod[] {
    return [
      ...(this.gatewayFor(store)?.methods ?? []),
      ...(store.counterPaymentEnabled ? [PaymentMethod.COUNTER] : []),
    ]
  }

  /** A new online order must pick a method this store takes. */
  assertCheckoutMethod(store: Store, method: PaymentMethod) {
    if (!this.checkoutMethods(store).includes(method)) throw methodUnavailable()
  }

  /** Online methods available to pay an existing order. */
  onlineMethods(store: Store): PaymentMethod[] {
    return this.gatewayFor(store)?.methods ?? []
  }

  /** Every attempt of the order, oldest first (staff order detail). */
  async listFor(order: Order) {
    return await Payment.query().where('orderId', order.id).orderBy('createdAt', 'asc')
  }

  /**
   * Manual "Reembolsar agora" from the staff order detail, for a cancelled
   * paid order whose automatic refund didn't go through.
   */
  async refundNow(order: Order, store: Store) {
    if (order.status !== OrderStatus.CANCELLED || !(await this.hasRefundable(order))) {
      throw new AppException(
        'Este pedido não tem pagamento a devolver.',
        409,
        'E_NOTHING_TO_REFUND'
      )
    }
    await this.refundCancelled(order, store)
  }

  /**
   * Money the gateway took for the order that goes back by itself: an
   * approved attempt (online or the card machine), one already refunded in
   * Mercado Pago that the order doesn't show yet, or a legacy Checkout Pro
   * payment. Counter receipts are given back by hand, and duplicates were
   * already given back.
   */
  async hasRefundable(order: Order) {
    if (order.paymentStatus === PaymentStatus.REFUNDED) return false
    const settled = await Payment.query()
      .where('orderId', order.id)
      .where((query) =>
        query
          .where('status', PaymentAttemptStatus.APPROVED)
          .orWhere((refunded) =>
            refunded
              .where('status', PaymentAttemptStatus.REFUNDED)
              .where((detail) =>
                detail.whereNull('statusDetail').orWhereNot('statusDetail', 'duplicate_refunded')
              )
          )
      )
      .first()
    if (settled) return true
    return (
      order.paymentMethod === PaymentMethod.MERCADO_PAGO &&
      order.paymentStatus === PaymentStatus.PAID &&
      Boolean(order.mercadoPagoPaymentId)
    )
  }

  /** Latest attempt of the order, shown on its tracking page. */
  async latestFor(order: Order) {
    return await Payment.query().where('orderId', order.id).orderBy('createdAt', 'desc').first()
  }

  /**
   * Starts a payment for an order waiting for it. A Pix still valid is
   * reused (reloads and retries show the same QR code); a card is charged
   * now and approved or rejected on the spot.
   */
  async pay(order: Order, store: Store, input: PayInput) {
    assertAwaitingPayment(order)
    const gateway = this.gatewayFor(store)
    if (!gateway || !gateway.methods.includes(input.method)) throw methodUnavailable()

    if (input.method === PaymentMethod.CARD) {
      assertInstallments(input.card?.installments ?? 1, store.maxInstallments, 'online')
    }

    // The order was placed earlier; the counter may have used the stock since.
    await this.assertStillInStock(order, store)

    if (input.method === PaymentMethod.PIX) {
      const open = await Payment.query()
        .where({
          orderId: order.id,
          method: PaymentMethod.PIX,
          status: PaymentAttemptStatus.PENDING,
        })
        .where('expiresAt', '>', DateTime.now().plus({ minutes: 1 }).toSQL()!)
        .orderBy('createdAt', 'desc')
        .first()
      if (open) return open
    }

    // The store may pass the card fee on: charged on top, kept apart from the order.
    const { fee, charged } = chargeFor(store, order.total, {
      card: input.method === PaymentMethod.CARD,
      paymentTypeId: input.card?.paymentTypeId,
      amount: input.amount,
    })

    const request = {
      orderId: order.id,
      amount: charged,
      description: `Pedido #${order.number} · ${store.name}`,
      payer: { name: order.customerName, email: input.payer.email },
      statementDescriptor: store.name,
      idempotencyKey: input.idempotencyKey ?? randomUUID(),
    }
    const result =
      input.method === PaymentMethod.PIX
        ? await gateway.createPix({
            ...request,
            expiresAt: DateTime.now().plus({ minutes: PIX_TTL_MINUTES }),
          })
        : await gateway.createCard({ ...request, card: input.card! })

    // The rate came from the type the page sent; the gateway knows the one it
    // charged. A charge priced for another rate isn't kept: it goes back and
    // the customer tries again (a card form changed by hand, a combo card).
    const mispriced =
      fee > 0 &&
      result.cardType !== undefined &&
      cardFee(store, order.total, cardTypeOf(result.cardType)) !== fee
    const payment = await Payment.create({
      orderId: order.id,
      storeId: store.id,
      gateway: gateway.name,
      method: input.method,
      gatewayPaymentId: result.gatewayPaymentId,
      status: result.status,
      statusDetail: result.statusDetail,
      amount: order.total,
      fee,
      pixQrCode: result.pix?.qrCode ?? null,
      pixTicketUrl: result.pix?.ticketUrl ?? null,
      challengeUrl: result.challengeUrl ?? null,
      // A 3-D Secure challenge lasts 40 minutes, then Mercado Pago expires the order.
      expiresAt:
        result.pix?.expiresAt ??
        (result.challengeUrl ? DateTime.now().plus({ minutes: CHALLENGE_TTL_MINUTES }) : null),
      payerEmail: input.payer.email.trim().toLowerCase(),
    })

    if (mispriced) {
      logger.warn(
        { orderId: order.id, sent: input.card?.paymentTypeId, charged: result.cardType },
        'card fee priced for another card type: the charge goes back'
      )
      await this.giveBackMispriced(payment, store)
      throw new AppException(
        'O tipo do cartão não confere com o escolhido. O valor foi devolvido: escolha crédito ou débito de novo e tente outra vez.',
        409,
        'E_CARD_TYPE_CHANGED'
      )
    }

    if (order.paymentMethod !== input.method) {
      order.paymentMethod = input.method
      await order.save()
    }
    await this.settle(order, payment)
    return payment
  }

  /**
   * Mercado Pago notifications, set up in the store's Mercado Pago panel:
   * "Order" for attempts on the Orders API, "Pagamentos" for older ones. The
   * body is never trusted: after checking the signature, the order (or
   * payment) is fetched from Mercado Pago with the store's token.
   */
  async handleWebhook(store: Store, input: WebhookInput) {
    if (!store.mercadoPagoAccessToken || !store.mercadoPagoWebhookSecret) {
      throw new AppException('Pagamento online não configurado', 404)
    }
    if (!input.dataId) throw new AppException('Notificação inválida', 400)
    if (
      !isValidWebhookSignature({
        signature: input.signature,
        requestId: input.requestId,
        dataId: input.dataId,
        secret: store.mercadoPagoWebhookSecret,
      })
    ) {
      throw new AppException('Assinatura inválida', 401, 'E_INVALID_SIGNATURE')
    }
    if (input.type !== 'order' && input.type !== 'payment') return

    const gateway = new MercadoPagoGateway(this.client, store)
    const result = await gateway.fetch(input.dataId)
    const payment =
      (await Payment.query()
        .where({
          storeId: store.id,
          gateway: gateway.name,
          gatewayPaymentId: result.gatewayPaymentId,
        })
        .first()) ?? (await this.unansweredBatch(store, gateway.name, result))
    if (payment && !payment.orderId) {
      await this.applyToBatch(payment, result)
      return
    }
    const orderId = payment?.orderId ?? result.orderId
    const order = orderId
      ? await Order.query().where({ id: orderId, storeId: store.id }).first()
      : null
    if (!order) {
      logger.warn(
        { paymentId: result.gatewayPaymentId, storeId: store.id },
        'payment for an unknown order'
      )
      return
    }

    if (!payment) {
      // Legacy Checkout Pro order (no Payment row): only approval matters.
      if (order.paymentMethod === PaymentMethod.MERCADO_PAGO) {
        if (result.status === PaymentAttemptStatus.APPROVED) {
          await this.orders.markPaid(order, { mercadoPagoPaymentId: result.gatewayPaymentId })
        }
        return
      }
      // An attempt of this order whose answer never reached us (a timeout
      // after Mercado Pago charged): record it now, so it pays the order or,
      // if the order was paid another way, goes back as a duplicate.
      if (
        input.type === 'order' &&
        result.orderId === order.id &&
        (order.paymentMethod === PaymentMethod.PIX || order.paymentMethod === PaymentMethod.CARD)
      ) {
        const recorded = await Payment.create({
          orderId: order.id,
          storeId: store.id,
          gateway: gateway.name,
          method: result.pix ? PaymentMethod.PIX : PaymentMethod.CARD,
          gatewayPaymentId: result.gatewayPaymentId,
          status: result.status,
          statusDetail: result.statusDetail,
          ...this.lateAttemptAmounts(order, result),
        })
        logger.warn(
          { orderId: order.id, paymentId: recorded.id },
          'payment attempt recorded from its webhook'
        )
        await this.settle(order, recorded)
      }
      return
    }
    await this.update(payment, result)
    await this.settle(order, payment)
  }

  /**
   * A machine charge for several orders whose answer never reached us (a
   * timeout after Mercado Pago took it): it was saved before it was sent, and
   * its id is the external reference.
   */
  private async unansweredBatch(store: Store, gateway: string, result: GatewayPayment) {
    if (!result.orderId) return null
    const payment = await Payment.query()
      .where({ id: result.orderId, storeId: store.id, gateway })
      .whereNull('orderId')
      .whereNull('gatewayPaymentId')
      .first()
    if (!payment) return null
    // Open again: should recording what it says fail, the next check reads it.
    // Once only: another webhook may have been here, and even settled it.
    await Payment.query().where('id', payment.id).whereNull('gatewayPaymentId').update({
      gatewayPaymentId: result.gatewayPaymentId,
      status: PaymentAttemptStatus.PENDING,
    })
    return await payment.refresh()
  }

  /** Development: approve the order's pending fake Pix. */
  async simulateApproval(order: Order) {
    const payment = await this.latestFor(order)
    if (!fakePaymentsEnabled() || payment?.gateway !== 'fake') {
      throw new AppException('Simulação disponível só no modo de teste.', 404)
    }
    payment.status = PaymentAttemptStatus.APPROVED
    payment.statusDetail = 'accredited'
    await payment.save()
    await this.settle(order, payment)
    return payment
  }

  /**
   * After a paid order is cancelled: refunds approved payments. Throws when
   * the gateway fails, so the RefundOrder job retries it.
   */
  async refundCancelled(order: Order, store: Store) {
    // Paid in part counts too (an online order with items added later and
    // not received yet): what the gateway took goes back.
    if (order.status !== OrderStatus.CANCELLED || order.paymentStatus === PaymentStatus.REFUNDED)
      return
    const settled = await Payment.query()
      .where('orderId', order.id)
      .whereIn('status', [PaymentAttemptStatus.APPROVED, PaymentAttemptStatus.REFUNDED])
    const approved = settled.filter((payment) => payment.status === PaymentAttemptStatus.APPROVED)
    // Legacy Checkout Pro orders only have the payment id on the order.
    const targets: { gatewayPaymentId: string; payment?: Payment }[] = approved.length
      ? approved.map((payment) => ({ gatewayPaymentId: payment.gatewayPaymentId!, payment }))
      : order.mercadoPagoPaymentId && settled.length === 0
        ? [{ gatewayPaymentId: order.mercadoPagoPaymentId }]
        : []
    if (targets.length === 0) {
      // Already refunded attempts (the webhook told us of a refund made in
      // Mercado Pago): the order only needs to say so.
      if (settled.length > 0) {
        order.paymentStatus = PaymentStatus.REFUNDED
        await order.save()
      }
      return
    }

    for (const target of targets) {
      await this.refundAt(this.gatewayOf(target.payment, store), target.gatewayPaymentId)
      if (target.payment) {
        target.payment.status = PaymentAttemptStatus.REFUNDED
        await target.payment.save()
      }
    }
    order.paymentStatus = PaymentStatus.REFUNDED
    await order.save()

    // Every attempt that went back, also those of an earlier run of the job
    // that failed halfway (they aren't targets any more). Duplicates and
    // mispriced charges were given back on their own.
    const refunded = await Payment.query()
      .where({ orderId: order.id, status: PaymentAttemptStatus.REFUNDED })
      .where((query) =>
        query
          .whereNull('statusDetail')
          .orWhereNotIn('statusDetail', ['duplicate_refunded', MISPRICED])
      )
    await this.sendRefundNotice(
      order,
      store,
      refunded.map((payment) => ({ payment }))
    )
  }

  /**
   * Refunds at the gateway, unless it was refunded there first (the store's
   * Mercado Pago app or panel): the provider refuses a second refund, so it
   * is only recorded. A failed lookup still tries the refund, which answers
   * for itself. Throws when the gateway fails (the jobs retry).
   */
  private async refundAt(gateway: PaymentGateway | null, gatewayPaymentId: string) {
    if (!gateway) throw new Error('no gateway to refund the payment')
    const current = await gateway.fetch(gatewayPaymentId).catch(() => null)
    if (current?.status !== PaymentAttemptStatus.REFUNDED) {
      await gateway.refund(gatewayPaymentId, `refund-${gatewayPaymentId}`)
    }
  }

  /**
   * Tells the payer what went back: the gateway's part, with the card fee
   * they paid (items added later and paid at the counter, or not paid,
   * aren't in it). Only when they gave an e-mail to pay.
   */
  private async sendRefundNotice(order: Order, store: Store, targets: { payment?: Payment }[]) {
    const payerEmail = targets.find((target) => target.payment?.payerEmail)?.payment?.payerEmail
    if (!payerEmail) return
    const refunded = targets.reduce(
      (sum, target) =>
        addMoney(
          sum,
          target.payment ? addMoney(target.payment.amount, target.payment.fee) : order.total
        ),
      0
    )
    const fees = targets.reduce((sum, target) => addMoney(sum, target.payment?.fee ?? 0), 0)
    await order.load((loader) =>
      loader.preload('items', (items) => items.orderBy('id').preload('addons'))
    )
    await mail.sendLater(
      new OrderRefundNotification(payerEmail, storeBrand(store), {
        ...orderEmailData(order, undefined, fees),
        totalLabel: formatMoney(refunded),
      })
    )
  }

  /**
   * Until when the order may still be paid by an attempt in progress: a
   * valid Pix or a card in a 3-D Secure challenge (their deadline), or a
   * card in review (half an hour more).
   */
  async payableUntil(order: Order): Promise<DateTime | null> {
    const latest = await this.latestFor(order)
    if (latest?.status !== PaymentAttemptStatus.PENDING) return null
    if (latest.expiresAt) return latest.expiresAt > DateTime.now() ? latest.expiresAt : null
    if (latest.method === PaymentMethod.PIX) return null
    return DateTime.now().plus({ minutes: 30 })
  }

  /**
   * The payer says they finished (a 3-D Secure challenge): read the latest
   * pending attempt from the gateway now instead of waiting for the webhook.
   */
  async sync(order: Order, store: Store) {
    const payment = await this.latestFor(order)
    if (payment) await this.refresh(order, store, payment)
  }

  /**
   * Reads a pending attempt from its gateway now and mirrors it on the order
   * (the tracking page after 3-D Secure, the expiry's last word, the POS
   * following a machine charge). Nothing for one already settled, or whose
   * gateway the store no longer has. `order` is null for a charge for several.
   */
  async refresh(order: Order | null, store: Store, payment: Payment) {
    if (payment.status !== PaymentAttemptStatus.PENDING || !payment.gatewayPaymentId) return
    const gateway = this.gatewayOf(payment, store)
    if (!gateway || gateway.name !== payment.gateway) return
    const result = await gateway.fetch(payment.gatewayPaymentId)
    if (!order) return await this.applyToBatch(payment, result)
    await this.update(payment, result)
    await this.settle(order, payment)
  }

  /**
   * How a machine charge for several orders ended (ADR 0031). An approval is
   * saved together with the orders' receipts, so it never reads as approved
   * before they are paid; when it paid none, it goes back whole. Anything
   * else leaves the orders as they were. Repeating it is safe.
   */
  async applyToBatch(payment: Payment, result: Pick<GatewayPayment, 'status' | 'statusDetail'>) {
    if (result.status !== PaymentAttemptStatus.APPROVED) {
      // An answer read earlier may be written later: it never takes back how
      // the charge ended (cancelled, refused, approved). Only a refund comes
      // after an approval.
      const over: Partial<Record<PaymentAttemptStatus, PaymentAttemptStatus[]>> = {
        [PaymentAttemptStatus.PENDING]: [PaymentAttemptStatus.PENDING],
        [PaymentAttemptStatus.REFUNDED]: Object.values(PaymentAttemptStatus),
      }
      await Payment.query()
        .where('id', payment.id)
        .whereIn(
          'status',
          over[result.status] ?? [
            PaymentAttemptStatus.PENDING,
            PaymentAttemptStatus.REJECTED,
            PaymentAttemptStatus.EXPIRED,
          ]
        )
        .update({ status: result.status, statusDetail: result.statusDetail })
      await payment.refresh()
      return
    }
    const received = await this.payLater.receiveCharge(payment, result.statusDetail)
    if (!received && payment.gateway === 'mercado_pago') await this.giveBack(payment)
  }

  /**
   * Before giving up on an unpaid order: asks the gateway about every attempt
   * still pending here. A webhook that never arrived (a wrong secret, an
   * outage) must not let a paid Pix be cancelled with the money kept. Throws
   * when the gateway can't be reached, so the caller retries instead of
   * cancelling blind.
   */
  async syncPending(order: Order, store: Store) {
    const pending = await Payment.query().where({
      orderId: order.id,
      status: PaymentAttemptStatus.PENDING,
    })
    for (const payment of pending) await this.refresh(order, store, payment)
  }

  /**
   * Orders waiting for their payment (online, or a POS order held for the
   * card machine) take their stock only once paid: check before charging.
   */
  async assertStillInStock(order: Order, store: Store) {
    await db.transaction(async (trx) => {
      const lines = await order.related('items').query().useTransaction(trx).preload('addons')
      await this.inventory.assertStock(
        store,
        lines.map((line) => ({
          itemId: line.itemId,
          addonIds: line.addons.flatMap((addon) => (addon.addonId ? [addon.addonId] : [])),
          quantity: line.quantity,
          name: line.name,
        })),
        trx
      )
    })
  }

  async update(payment: Payment, result: GatewayPayment) {
    payment.status = result.status
    // A mispriced charge keeps its mark: settle gives it back.
    if (payment.statusDetail !== MISPRICED) payment.statusDetail = result.statusDetail
    // The challenge page only matters while the payer still has to confirm.
    const challengeUrl =
      result.status === PaymentAttemptStatus.PENDING ? (result.challengeUrl ?? null) : null
    // A challenge that shows up later (webhook, sync) gets Mercado Pago's 40 minutes too.
    if (challengeUrl && !payment.challengeUrl && !payment.expiresAt) {
      payment.expiresAt = DateTime.now().plus({ minutes: CHALLENGE_TTL_MINUTES })
    }
    payment.challengeUrl = challengeUrl
    await payment.save()
  }

  /**
   * Gives back an approved payment the order didn't need: it was already
   * paid by another one, or mispriced (giveBackMispriced). Throws when the
   * gateway fails (the job retries).
   */
  async refundDuplicate(payment: Payment, store: Store) {
    if (payment.status !== PaymentAttemptStatus.APPROVED || !payment.gatewayPaymentId) return
    await this.refundAt(this.gatewayOf(payment, store), payment.gatewayPaymentId)
    payment.status = PaymentAttemptStatus.REFUNDED
    const mispriced = payment.statusDetail === MISPRICED
    payment.statusDetail = mispriced ? MISPRICED : 'duplicate_refunded'
    await payment.save()
    logger.warn(
      { orderId: payment.orderId, paymentId: payment.id },
      mispriced
        ? 'card charge priced for another card type was refunded'
        : 'order paid twice: the extra payment was refunded'
    )
  }

  /**
   * The order's part and the card fee of an attempt first seen in its
   * webhook. While nothing was received the order is as it was priced
   * (online orders aren't repriced while unpaid): what Mercado Pago charged
   * beyond it is the fee. Once something was received the order may have
   * changed since (items added or removed), and the attempt goes back as a
   * duplicate: it is recorded whole, with no fee to split from it.
   */
  private lateAttemptAmounts(order: Order, result: GatewayPayment) {
    if (result.pix || result.amount === undefined) return { amount: order.total, fee: 0 }
    if ((order.amountPaid ?? 0) > 0) return { amount: result.amount, fee: 0 }
    return { amount: order.total, fee: Math.max(0, addMoney(result.amount, -order.total)) }
  }

  /**
   * Gives back a card charge priced with another card type's fee. Approved:
   * refunded now, or by the job when Mercado Pago doesn't answer. Rejected:
   * nothing was charged. Waiting for 3-D Secure: shown as refused (no
   * challenge to finish); if the bank approves it anyway, settle gives it back.
   */
  private async giveBackMispriced(payment: Payment, store: Store) {
    payment.statusDetail = MISPRICED
    if (payment.status === PaymentAttemptStatus.PENDING) {
      payment.status = PaymentAttemptStatus.REJECTED
      payment.challengeUrl = null
      payment.expiresAt = null
    }
    await payment.save()
    if (payment.status !== PaymentAttemptStatus.APPROVED) return
    try {
      await this.refundDuplicate(payment, store)
    } catch (error) {
      logger.warn({ err: error, paymentId: payment.id }, 'mispriced card charge: refund queued')
      await this.giveBack(payment)
    }
  }

  /**
   * An approved payment the order didn't need goes back through
   * `RefundDuplicatePayment` (retried). Imported here: the job injects this
   * service.
   */
  private async giveBack(payment: Payment) {
    const { default: RefundDuplicatePayment } = await import('#jobs/refund_duplicate_payment')
    await RefundDuplicatePayment.dispatchFor(payment)
  }

  /** Mirrors the attempt on the order (only the latest attempt decides). */
  async settle(order: Order, payment: Payment) {
    if (payment.statusDetail === MISPRICED) {
      if (payment.status === PaymentAttemptStatus.APPROVED && payment.gateway === 'mercado_pago') {
        await this.giveBack(payment)
      }
      return
    }
    if (payment.status === PaymentAttemptStatus.APPROVED) {
      await this.orders.markPaid(order, { payment })
      await order.refresh()
      // markPaid records, under the order's lock, the approvals the order
      // needed (a receipt each). One it didn't need came second (cash first,
      // another charge, a late Pix): it goes back. The same approval notified
      // twice finds its own receipt.
      const receipt = await OrderReceipt.findBy('paymentId', payment.id)
      if (!receipt) {
        if (payment.gateway === 'mercado_pago') await this.giveBack(payment)
        return
      }
      await SendOrderReceipt.dispatchFor(payment)
      // Paid after it expired (a late Pix): give the money back.
      if (order.status === OrderStatus.CANCELLED) {
        const { default: RefundOrder } = await import('#jobs/refund_order')
        await RefundOrder.dispatchFor(order)
      }
      return
    }
    // A card machine charge that didn't go through leaves the order as it
    // was (in the kitchen, to be paid): try again or take it another way.
    if (payment.method === PaymentMethod.POINT) return
    const latest = await this.latestFor(order)
    if (latest?.id !== payment.id) return
    if (payment.status === PaymentAttemptStatus.PENDING) await this.orders.markPaymentPending(order)
    if (
      payment.status === PaymentAttemptStatus.REJECTED ||
      payment.status === PaymentAttemptStatus.EXPIRED
    ) {
      await this.orders.markPaymentFailed(order)
    }
  }
}
