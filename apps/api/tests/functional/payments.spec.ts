import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import app from '@adonisjs/core/services/app'
import { createHmac } from 'node:crypto'
import AppException from '#exceptions/app_exception'
import StoreRole from '#enums/store_role'
import OrderStatus from '#enums/order_status'
import Order from '#models/order'
import Payment from '#models/payment'
import Ingredient from '#models/ingredient'
import MercadoPagoClient, {
  type MercadoPagoOrder,
  type MercadoPagoPayment,
  type OrderInput,
} from '#payments/mercado_pago_client'
import { createMenuStore, createUser, linkUser } from '#tests/helpers/fixtures'
import { fakeQueue, runJob } from '#tests/helpers/queue'
import ExpireUnpaidOrder from '#jobs/expire_unpaid_order'
import RefundOrder from '#jobs/refund_order'
import RefundDuplicatePayment from '#jobs/refund_duplicate_payment'
import SendOrderReceipt from '#jobs/send_order_receipt'
import mail from '@adonisjs/mail/services/main'
import OrderReceiptNotification from '#mails/order_receipt_notification'
import OrderRefundNotification from '#mails/order_refund_notification'
import { formatMoney } from '#mails/layout'
import { money } from '#helpers/money'
import PaymentAttemptStatus from '#enums/payment_attempt_status'
import PaymentMethod from '#enums/payment_method'
import { emptyDatabase } from '#tests/helpers/database'
import PublicOrderService from '#services/public_order_service'

const TOKEN = 'TEST-1234567890-abcdef'
const PUBLIC_KEY = 'TEST-0b7c6a2e-3d4f-4a1b-9c8d-123456789abc'
const SECRET = 'webhook-secret-123'
const customer = { name: 'Ana', phone: '11987654321' }
const payer = { email: 'ana@example.com' }

/** Mercado Pago double: records requests, answers like the Orders API. */
class FakeMercadoPago extends MercadoPagoClient {
  created: { input: OrderInput; idempotencyKey: string }[] = []
  refunds: string[] = []
  orders = new Map<string, MercadoPagoOrder>()
  /** Attempts made before the Orders API (numeric ids). */
  legacyPayments = new Map<string, MercadoPagoPayment>()
  nextCardStatus: 'processed' | 'failed' = 'processed'
  /** The card type Mercado Pago charges as; the one sent when unset. */
  chargeCardAs?: string
  /** Charges, then the answer never arrives (a timeout). */
  loseAnswer = false
  failing = false

  async createOrder(_token: string, input: OrderInput, idempotencyKey: string) {
    if (this.failing) throw new AppException('down', 502, 'E_PAYMENT_PROVIDER')
    this.created.push({ input, idempotencyKey })
    const id = `ORD${1000 + this.created.length}`
    const method = input.transactions.payments[0].payment_method
    const order: MercadoPagoOrder =
      method.id === 'pix'
        ? {
            id,
            status: 'action_required',
            status_detail: 'waiting_transfer',
            external_reference: input.external_reference,
            transactions: {
              payments: [
                {
                  id: `PAY${id}`,
                  status: 'action_required',
                  status_detail: 'waiting_transfer',
                  payment_method: {
                    id: 'pix',
                    qr_code: `PIX-${id}`,
                    ticket_url: `https://mp/ticket/${id}`,
                  },
                },
              ],
            },
          }
        : method.token === 'challenge'
          ? {
              id,
              status: 'action_required',
              status_detail: 'pending_challenge',
              external_reference: input.external_reference,
              transactions: {
                payments: [
                  {
                    id: `PAY${id}`,
                    status: 'action_required',
                    status_detail: 'pending_challenge',
                    payment_method: {
                      id: method.id,
                      type: this.chargeCardAs ?? method.type,
                      transaction_security: {
                        url: `https://3ds.mp/challenge/${id}`,
                        status: 'pending',
                      },
                    },
                  },
                ],
              },
            }
          : {
              id,
              status: this.nextCardStatus,
              status_detail: this.nextCardStatus === 'processed' ? 'accredited' : 'failed',
              external_reference: input.external_reference,
              total_amount: input.total_amount,
              transactions: {
                payments: [
                  {
                    id: `PAY${id}`,
                    status: this.nextCardStatus,
                    status_detail:
                      this.nextCardStatus === 'processed' ? 'accredited' : 'rejected_by_issuer',
                    payment_method: { id: method.id, type: this.chargeCardAs ?? method.type },
                  },
                ],
              },
            }
    this.orders.set(id, order)
    if (this.loseAnswer) throw new AppException('timeout', 504, 'E_PAYMENT_PROVIDER')
    return order
  }

  /** What Mercado Pago reports after the customer pays the Pix. */
  approve(id: string) {
    const order = this.orders.get(id)!
    order.status = 'processed'
    order.status_detail = 'accredited'
    order.transactions!.payments![0].status = 'processed'
    order.transactions!.payments![0].status_detail = 'accredited'
  }

  /** The bank refused the 3-D Secure challenge. */
  failChallenge(id: string) {
    const order = this.orders.get(id)!
    order.status = 'failed'
    order.status_detail = 'failed'
    order.transactions!.payments![0].status = 'failed'
    order.transactions!.payments![0].status_detail = 'cc_rejected_3ds_challenge'
  }

  /** The store refunded it in Mercado Pago's own app: a second refund is refused. */
  refundElsewhere(id: string) {
    const order = this.orders.get(id)!
    order.status = 'refunded'
    order.status_detail = 'refunded'
    order.transactions!.payments![0].status = 'refunded'
    this.refundedElsewhere.add(id)
  }

  refundedElsewhere = new Set<string>()

  async getOrder(_token: string, orderId: string) {
    return this.orders.get(orderId)!
  }

  async getPayment(_token: string, paymentId: string) {
    return this.legacyPayments.get(paymentId)!
  }

  failRefunds = false

  async refundOrder(_token: string, orderId: string) {
    if (this.failRefunds || this.refundedElsewhere.has(orderId)) {
      throw new AppException('down', 502, 'E_PAYMENT_PROVIDER')
    }
    this.refunds.push(orderId)
  }

  async refundPayment(_token: string, paymentId: string) {
    if (this.failRefunds) throw new AppException('down', 502, 'E_PAYMENT_PROVIDER')
    this.refunds.push(paymentId)
  }
}

function signature(dataId: string, requestId: string, secret = SECRET) {
  const ts = '1700000000'
  const v1 = createHmac('sha256', secret)
    .update(`id:${dataId};request-id:${requestId};ts:${ts};`)
    .digest('hex')
  return `ts=${ts},v1=${v1}`
}

async function onlinePaymentStore(options = { card: true }) {
  const menu = await createMenuStore()
  menu.store.merge({
    mercadoPagoAccessToken: TOKEN,
    mercadoPagoWebhookSecret: SECRET,
    mercadoPagoPublicKey: options.card ? PUBLIC_KEY : null,
  })
  await menu.store.save()
  return menu
}

test.group('Payments (in-app checkout)', (group) => {
  let fake: FakeMercadoPago
  let queue: ReturnType<typeof fakeQueue>
  group.each.setup(() => {
    queue = fakeQueue()
  })
  group.each.setup(() => {
    fake = new FakeMercadoPago()
    app.container.swap(MercadoPagoClient, () => fake)
    return () => app.container.restore(MercadoPagoClient)
  })
  group.each.setup(() => emptyDatabase)

  /** Places an online order and returns its public token. */
  async function placeOrder(
    client: ApiClient,
    slug: string,
    itemId: string,
    paymentMethod = 'pix'
  ) {
    const response = await client
      .post(`/api/v1/public/menu/${slug}/orders`)
      .json({ customer, paymentMethod, lines: [{ itemId, quantity: 1 }] })
    response.assertStatus(200)
    return response.body().data.publicToken as string
  }

  test('credentials are stored encrypted; the public key is public', async ({ client, assert }) => {
    const manager = await createUser()
    const { store } = await createMenuStore()
    await linkUser(store, manager, StoreRole.MANAGER)

    const response = await client
      .put(`/api/v1/stores/${store.id}/payment-settings`)
      .json({
        mercadoPagoAccessToken: TOKEN,
        mercadoPagoWebhookSecret: SECRET,
        mercadoPagoPublicKey: PUBLIC_KEY,
      })
      .loginAs(manager)
    const show = await client.get(`/api/v1/stores/${store.id}`).loginAs(manager)
    const raw = await Order.query().client.from('stores').where('id', store.id).first()

    response.assertBodyContains({
      data: { mercadoPagoEnabled: true, mercadoPagoPublicKey: PUBLIC_KEY },
    })
    assert.notProperty(show.body().data, 'mercadoPagoAccessToken')
    assert.notInclude(raw.mercado_pago_access_token, TOKEN)
  })

  test('the menu offers Pix, card (with a public key) and the counter', async ({
    client,
    assert,
  }) => {
    const withCard = await onlinePaymentStore()
    const pixOnly = await onlinePaymentStore({ card: false })
    const offline = await createMenuStore()

    const methods = async (slug: string) => {
      const response = await client.get(`/api/v1/public/menu/${slug}`)
      return response.body().data.store.paymentMethods
    }

    assert.deepEqual(await methods(withCard.store.slug), ['pix', 'card', 'counter'])
    assert.deepEqual(await methods(pixOnly.store.slug), ['pix', 'counter'])
    assert.deepEqual(await methods(offline.store.slug), ['counter'])

    const refused = await client
      .post(`/api/v1/public/menu/${pixOnly.store.slug}/orders`)
      .json({ customer, paymentMethod: 'card', lines: [{ itemId: pixOnly.carne.id, quantity: 1 }] })
    refused.assertStatus(422)
    refused.assertBodyContains({ code: 'E_PAYMENT_METHOD_UNAVAILABLE' })
  })

  test('a repeated key answers the order it created, even after the method was turned off', async ({
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    const orders = await app.container.make(PublicOrderService)
    const input = {
      customer,
      paymentMethod: PaymentMethod.PIX,
      lines: [{ itemId: carne.id, quantity: 1 }],
    }
    const first = await orders.place(store, input, 'checkout-key')

    // The answer got lost and the replay window passed; meanwhile Pix went off.
    store.mercadoPagoAccessToken = null
    await store.save()
    const again = await orders.place(store, input, 'checkout-key')
    assert.equal(again.publicToken, first.publicToken)

    const refused = await orders.place(store, input, 'another-key').catch((error) => error)
    assert.equal(refused.code, 'E_PAYMENT_METHOD_UNAVAILABLE')
  })

  test('Pix: the order waits with a QR code; retries reuse it', async ({ client, assert }) => {
    const { store, carne } = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id)

    const tracked = await client.get(`/api/v1/public/orders/${token}`)
    tracked.assertBodyContains({
      data: { status: 'pending_payment', payment: null, checkout: { methods: ['pix', 'card'] } },
    })

    const first = await client
      .post(`/api/v1/public/orders/${token}/payments`)
      .header('idempotency-key', 'browser-key-1')
      .json({ method: 'pix', payer })
    const again = await client
      .post(`/api/v1/public/orders/${token}/payments`)
      .header('idempotency-key', 'browser-key-2')
      .json({ method: 'pix', payer })

    first.assertStatus(200)
    assert.equal(first.body().data.payment.pix.qrCode, 'PIX-ORD1001')
    assert.equal(again.body().data.payment.pix.qrCode, 'PIX-ORD1001')
    assert.isNotNull(first.body().data.payment.pix.expiresAt)
    assert.lengthOf(fake.created, 1)
    const sent = fake.created[0]
    assert.deepInclude(sent.input, {
      type: 'online',
      processing_mode: 'automatic',
      total_amount: '15.00',
    })
    assert.deepEqual(sent.input.transactions.payments[0], {
      amount: '15.00',
      expiration_time: 'PT30M',
      payment_method: { id: 'pix', type: 'bank_transfer' },
    })
    assert.equal(sent.input.payer.email, payer.email)
    assert.include(sent.idempotencyKey, 'browser-key-1')
  })

  test('an approved Pix (webhook) sends the order to the kitchen', async ({ client, assert }) => {
    const { store, carne } = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id)
    await client.post(`/api/v1/public/orders/${token}/payments`).json({ method: 'pix', payer })
    fake.approve('ORD1001')

    const webhook = await client
      .post(`/api/v1/webhooks/mercado-pago/${store.id}`)
      .header('x-signature', signature('ORD1001', 'req-1'))
      .header('x-request-id', 'req-1')
      .json({ type: 'order', action: 'order.processed', data: { id: 'ORD1001' } })

    webhook.assertStatus(200)
    const order = await Order.findByOrFail('publicToken', token)
    assert.equal(order.status, 'received')
    assert.equal(order.paymentStatus, 'paid')
    const payment = await Payment.findByOrFail('orderId', order.id)
    assert.equal(payment.status, 'approved')
  })

  test('card: approved on the spot; rejected can retry with Pix', async ({ client }) => {
    const { store, carne, queijo } = await onlinePaymentStore()
    const card = { token: 'card-token', installments: 1, paymentMethodId: 'master' }

    const approvedToken = await placeOrder(client, store.slug, carne.id, 'card')
    const approved = await client
      .post(`/api/v1/public/orders/${approvedToken}/payments`)
      .json({ method: 'card', payer, card })
    approved.assertBodyContains({ data: { status: 'received', paymentStatus: 'paid' } })

    fake.nextCardStatus = 'failed'
    const rejectedToken = await placeOrder(client, store.slug, queijo.id, 'card')
    const rejected = await client
      .post(`/api/v1/public/orders/${rejectedToken}/payments`)
      .json({ method: 'card', payer, card })
    rejected.assertBodyContains({
      data: {
        status: 'pending_payment',
        paymentStatus: 'failed',
        payment: { method: 'card', status: 'rejected', statusDetail: 'rejected_by_issuer' },
      },
    })

    const pix = await client
      .post(`/api/v1/public/orders/${rejectedToken}/payments`)
      .json({ method: 'pix', payer })
    pix.assertBodyContains({
      data: { paymentMethod: 'pix', paymentStatus: 'pending', payment: { status: 'pending' } },
    })

    const cardWithoutToken = await client
      .post(`/api/v1/public/orders/${rejectedToken}/payments`)
      .json({ method: 'card', payer })
    cardWithoutToken.assertStatus(422)
  })

  test('forged or foreign notifications change nothing', async ({ client, assert }) => {
    const { store, carne } = await onlinePaymentStore()
    const other = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id)
    await client.post(`/api/v1/public/orders/${token}/payments`).json({ method: 'pix', payer })
    fake.approve('ORD1001')

    const forged = await client
      .post(`/api/v1/webhooks/mercado-pago/${store.id}`)
      .header('x-signature', signature('ORD1001', 'req', 'wrong-secret'))
      .header('x-request-id', 'req')
      .json({ type: 'order', action: 'order.processed', data: { id: 'ORD1001' } })
    // Valid signature for the other store, but the payment belongs to this store's order.
    const foreign = await client
      .post(`/api/v1/webhooks/mercado-pago/${other.store.id}`)
      .header('x-signature', signature('ORD1001', 'req'))
      .header('x-request-id', 'req')
      .json({ type: 'order', action: 'order.processed', data: { id: 'ORD1001' } })

    forged.assertStatus(401)
    foreign.assertStatus(200)
    const order = await Order.findByOrFail('publicToken', token)
    assert.equal(order.status, 'pending_payment')
  })

  test('cancelling a paid order refunds it automatically', async ({ client, assert }) => {
    const { store, carne } = await onlinePaymentStore()
    const manager = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: { token: 't', installments: 1, paymentMethodId: 'visa' },
    })
    const order = await Order.findByOrFail('publicToken', token)

    const cancel = await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/cancel`)
      .loginAs(manager)

    cancel.assertStatus(200)
    // Refunds run in a job (retried if the gateway is down).
    queue.assertPushed('RefundOrder', { payload: { orderId: order.id } })
    await runJob(RefundOrder, { orderId: order.id })
    assert.deepEqual(fake.refunds, ['ORD1001'])
    await order.refresh()
    assert.equal(order.paymentStatus, 'refunded')
  })

  test('paid by card, then a drink added and not received yet: cancelling still refunds the card', async ({
    client,
    assert,
  }) => {
    const { store, carne, coca } = await onlinePaymentStore()
    const manager = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: { token: 't', installments: 1, paymentMethodId: 'visa' },
    })
    const order = await Order.findByOrFail('publicToken', token)
    const base = `/api/v1/stores/${store.id}/orders/${order.id}`

    const added = await client
      .post(`${base}/items`)
      .json({ lines: [{ itemId: coca.id, quantity: 1 }] })
      .loginAs(manager)
    added.assertBodyContains({ data: { amountDue: 6, paymentStatus: 'pending' } })
    // The customer's page says what is left, at the counter.
    const tracked = await client.get(`/api/v1/public/orders/${token}`)
    tracked.assertBodyContains({ data: { amountDue: 6, paymentStatus: 'pending' } })

    const cancel = await client.post(`${base}/cancel`).loginAs(manager)
    cancel.assertStatus(200)
    queue.assertPushed('RefundOrder', { payload: { orderId: order.id } })
    await runJob(RefundOrder, { orderId: order.id })
    assert.deepEqual(fake.refunds, ['ORD1001'])
  })

  test('unpaid online orders expire; a Pix in progress postpones it', async ({
    client,
    assert,
  }) => {
    const { store, carne, queijo } = await onlinePaymentStore()
    const unpaid = await placeOrder(client, store.slug, carne.id)
    const withPix = await placeOrder(client, store.slug, queijo.id)
    await client.post(`/api/v1/public/orders/${withPix}/payments`).json({ method: 'pix', payer })
    const unpaidOrder = await Order.findByOrFail('publicToken', unpaid)
    const pixOrder = await Order.findByOrFail('publicToken', withPix)

    queue.assertPushed('ExpireUnpaidOrder', { payload: { orderId: unpaidOrder.id } })
    await runJob(ExpireUnpaidOrder, { orderId: unpaidOrder.id })
    await runJob(ExpireUnpaidOrder, { orderId: pixOrder.id })

    await unpaidOrder.refresh()
    await pixOrder.refresh()
    assert.equal(unpaidOrder.status, 'cancelled')
    assert.equal(pixOrder.status, 'pending_payment')
    // Checked again after the Pix expires.
    assert.equal(
      queue.getPushedJobs().filter((job) => job.job.name === 'ExpireUnpaidOrder').length,
      3
    )
  })

  test('a Pix paid after the order expired is refunded', async ({ client, assert }) => {
    const { store, carne } = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id)
    await client.post(`/api/v1/public/orders/${token}/payments`).json({ method: 'pix', payer })
    const order = await Order.findByOrFail('publicToken', token)
    await Payment.query()
      .where('orderId', order.id)
      .update({ expiresAt: new Date(Date.now() - 1000) })
    await runJob(ExpireUnpaidOrder, { orderId: order.id })

    fake.approve('ORD1001')
    await client
      .post(`/api/v1/webhooks/mercado-pago/${store.id}`)
      .header('x-signature', signature('ORD1001', 'req-late'))
      .header('x-request-id', 'req-late')
      .json({ type: 'order', action: 'order.processed', data: { id: 'ORD1001' } })

    await order.refresh()
    assert.equal(order.status, 'cancelled')
    queue.assertPushed('RefundOrder', { payload: { orderId: order.id } })
  })

  test('a Pix paid whose webhook never came: the expiry asks Mercado Pago and keeps the order', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id)
    await client.post(`/api/v1/public/orders/${token}/payments`).json({ method: 'pix', payer })
    const order = await Order.findByOrFail('publicToken', token)
    await Payment.query()
      .where('orderId', order.id)
      .update({ expiresAt: new Date(Date.now() - 1000) })
    // Paid in the bank app; the webhook is lost (a wrong secret, an outage).
    fake.approve('ORD1001')

    await runJob(ExpireUnpaidOrder, { orderId: order.id })

    await order.refresh()
    assert.equal(order.paymentStatus, 'paid')
    assert.notEqual(order.status, 'cancelled')
    queue.assertNotPushed('RefundOrder')
  })

  test('Mercado Pago unreachable at the expiry: the order is not cancelled blind', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id)
    await client.post(`/api/v1/public/orders/${token}/payments`).json({ method: 'pix', payer })
    const order = await Order.findByOrFail('publicToken', token)
    await Payment.query()
      .where('orderId', order.id)
      .update({ expiresAt: new Date(Date.now() - 1000) })
    fake.getOrder = async () => {
      throw new AppException('down', 504, 'E_PAYMENT_PROVIDER_UNAVAILABLE')
    }

    await assert.rejects(() => runJob(ExpireUnpaidOrder, { orderId: order.id }))
    await order.refresh()
    assert.equal(order.status, 'pending_payment')
  })

  test('a webhook for an attempt whose answer was lost records it and pays the order', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id)
    await client.post(`/api/v1/public/orders/${token}/payments`).json({ method: 'pix', payer })
    const order = await Order.findByOrFail('publicToken', token)
    // Charged at Mercado Pago, but the answer never reached us: no attempt here.
    await Payment.query().where('orderId', order.id).delete()
    fake.approve('ORD1001')

    await client
      .post(`/api/v1/webhooks/mercado-pago/${store.id}`)
      .header('x-signature', signature('ORD1001', 'req-orphan'))
      .header('x-request-id', 'req-orphan')
      .json({ type: 'order', action: 'order.processed', data: { id: 'ORD1001' } })

    await order.refresh()
    assert.equal(order.paymentStatus, 'paid')
    const recorded = await Payment.query().where('orderId', order.id).firstOrFail()
    assert.equal(recorded.gatewayPaymentId, 'ORD1001')
    assert.equal(recorded.status, 'approved')
  })

  test('a gateway failure leaves the order payable', async ({ client, assert }) => {
    const { store, carne } = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id)
    fake.failing = true

    const failed = await client
      .post(`/api/v1/public/orders/${token}/payments`)
      .json({ method: 'pix', payer })
    failed.assertStatus(502)

    fake.failing = false
    const retried = await client
      .post(`/api/v1/public/orders/${token}/payments`)
      .json({ method: 'pix', payer })
    retried.assertBodyContains({
      data: { status: 'pending_payment', payment: { status: 'pending' } },
    })
    assert.lengthOf(fake.created, 1)
  })

  test('paid orders and counter orders are not payable here', async ({ client }) => {
    const { store, carne } = await onlinePaymentStore()
    const counter = await placeOrder(client, store.slug, carne.id, 'counter')

    const response = await client
      .post(`/api/v1/public/orders/${counter}/payments`)
      .json({ method: 'pix', payer })
    const simulate = await client.post(`/api/v1/public/orders/${counter}/payments/simulate`)

    response.assertStatus(409)
    simulate.assertStatus(404)
  })
  test('staff see the attempts; a failed refund can be retried by a manager', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    const manager = await createUser()
    const attendant = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    await linkUser(store, attendant, StoreRole.ATTENDANT)
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    fake.nextCardStatus = 'failed'
    await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: { token: 't1', installments: 1, paymentMethodId: 'visa' },
    })
    fake.nextCardStatus = 'processed'
    await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: { token: 't2', installments: 1, paymentMethodId: 'visa' },
    })
    const order = await Order.findByOrFail('publicToken', token)

    await client.post(`/api/v1/stores/${store.id}/orders/${order.id}/cancel`).loginAs(manager)
    fake.failRefunds = true
    await assert.rejects(() => runJob(RefundOrder, { orderId: order.id }))

    const detail = await client
      .get(`/api/v1/stores/${store.id}/orders/${order.id}`)
      .loginAs(manager)
    detail.assertBodyContains({
      data: {
        refundPending: true,
        payments: [
          { method: 'card', status: 'rejected' },
          { method: 'card', status: 'approved' },
        ],
      },
    })
    assert.notProperty(detail.body().data.payments[0], 'gatewayPaymentId')

    fake.failRefunds = false
    const byAttendant = await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/refund`)
      .loginAs(attendant)
    const refunded = await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/refund`)
      .loginAs(manager)
    const again = await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/refund`)
      .loginAs(manager)

    byAttendant.assertStatus(403)
    refunded.assertBodyContains({ data: { paymentStatus: 'refunded', refundPending: false } })
    again.assertStatus(409)
  })

  test('a payment already refunded in Mercado Pago only gets recorded', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    const manager = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    fake.nextCardStatus = 'processed'
    await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: { token: 't1', installments: 1, paymentMethodId: 'visa' },
    })
    const order = await Order.findByOrFail('publicToken', token)
    const attempt = await Payment.findByOrFail('orderId', order.id)
    // The store refunds it in the Mercado Pago app, then cancels the order.
    fake.refundElsewhere(attempt.gatewayPaymentId!)
    await client.post(`/api/v1/stores/${store.id}/orders/${order.id}/cancel`).loginAs(manager)
    await runJob(RefundOrder, { orderId: order.id })

    await order.refresh()
    await attempt.refresh()
    assert.equal(order.paymentStatus, 'refunded')
    assert.equal(attempt.status, 'refunded')
    assert.deepEqual(fake.refunds, [])
  })

  test('an attempt the webhook marked refunded settles the order on retry', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    const manager = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    fake.nextCardStatus = 'processed'
    await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: { token: 't1', installments: 1, paymentMethodId: 'visa' },
    })
    const order = await Order.findByOrFail('publicToken', token)
    fake.failRefunds = true
    await client.post(`/api/v1/stores/${store.id}/orders/${order.id}/cancel`).loginAs(manager)
    await assert.rejects(() => runJob(RefundOrder, { orderId: order.id }))
    // Mercado Pago's webhook reports the refund made in its app.
    await Payment.query().where('orderId', order.id).update({ status: 'refunded' })

    const retried = await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/refund`)
      .loginAs(manager)

    retried.assertBodyContains({ data: { paymentStatus: 'refunded', refundPending: false } })
    assert.deepEqual(fake.refunds, [])
  })

  test('card installments follow the store limit', async ({ client }) => {
    const { store, carne, queijo } = await onlinePaymentStore()
    const manager = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    const card = { token: 'tk', installments: 3, paymentMethodId: 'master' }

    const first = await placeOrder(client, store.slug, carne.id, 'card')
    const refused = await client
      .post(`/api/v1/public/orders/${first}/payments`)
      .json({ method: 'card', payer, card })

    const settings = await client
      .put(`/api/v1/stores/${store.id}/payment-settings`)
      .json({ maxInstallments: 6 })
      .loginAs(manager)
    const second = await placeOrder(client, store.slug, queijo.id, 'card')
    const tracked = await client.get(`/api/v1/public/orders/${second}`)
    const accepted = await client
      .post(`/api/v1/public/orders/${second}/payments`)
      .json({ method: 'card', payer, card })

    refused.assertStatus(422)
    settings.assertBodyContains({ data: { maxInstallments: 6 } })
    tracked.assertBodyContains({ data: { checkout: { maxInstallments: 6 } } })
    accepted.assertBodyContains({ data: { paymentStatus: 'paid' } })
  })

  test('an approved payment e-mails one receipt to the payer', async ({ client, assert }) => {
    const mails = mail.fake()
    const { store, carne } = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id)
    await client
      .post(`/api/v1/public/orders/${token}/payments`)
      .json({ method: 'pix', payer: { email: ' Ana@Example.com ' } })
    fake.approve('ORD1001')

    // Mercado Pago repeats notifications.
    for (const requestId of ['req-1', 'req-2']) {
      await client
        .post(`/api/v1/webhooks/mercado-pago/${store.id}`)
        .header('x-signature', signature('ORD1001', requestId))
        .header('x-request-id', requestId)
        .json({ type: 'order', action: 'order.processed', data: { id: 'ORD1001' } })
    }

    const payment = await Payment.findByOrFail('gatewayPaymentId', 'ORD1001')
    assert.equal(payment.payerEmail, 'ana@example.com')
    queue.assertPushed('SendOrderReceipt', { payload: { paymentId: payment.id } })
    // Even if the job runs twice (retry, duplicate), one receipt goes out.
    await runJob(SendOrderReceipt, { paymentId: payment.id })
    await runJob(SendOrderReceipt, { paymentId: payment.id })

    mails.mails.assertSentCount(OrderReceiptNotification, 1)
    const order = await Order.findByOrFail('publicToken', token)
    mails.mails.assertSent(OrderReceiptNotification, (sent) => {
      sent.message.assertTo('ana@example.com')
      sent.message.assertSubject(`Pagamento confirmado · Pedido #${order.number} · ${store.name}`)
      sent.message.assertHtmlIncludes(`/pedido/${token}`)
      // In the kitchen's queue: when to come (the store's estimate, no pace yet).
      sent.message.assertHtmlIncludes(/Pronto em cerca de \d+ minutos/)
      return true
    })
    await payment.refresh()
    assert.isNotNull(payment.receiptSentAt)
    mail.restore()
  })

  test('a receipt that goes out after the hand-over does not send the customer back to the counter', async ({
    client,
    assert,
  }) => {
    const mails = mail.fake()
    const { store, carne } = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id)
    await client
      .post(`/api/v1/public/orders/${token}/payments`)
      .json({ method: 'pix', payer: { email: 'ana@example.com' } })
    fake.approve('ORD1001')
    await client
      .post(`/api/v1/webhooks/mercado-pago/${store.id}`)
      .header('x-signature', signature('ORD1001', 'req-1'))
      .header('x-request-id', 'req-1')
      .json({ type: 'order', action: 'order.processed', data: { id: 'ORD1001' } })
    // The job ran late (a queue backlog): the order was already handed over.
    await Order.query().where('publicToken', token).update({ status: OrderStatus.COMPLETED })

    const payment = await Payment.findByOrFail('gatewayPaymentId', 'ORD1001')
    await runJob(SendOrderReceipt, { paymentId: payment.id })

    mails.mails.assertSent(OrderReceiptNotification, (sent) => {
      sent.message.assertHtmlIncludes('o pedido já foi retirado')
      const html = String(sent.message.nodeMailerMessage.html)
      assert.notInclude(html, 'Já pode retirar')
      assert.notInclude(html, 'Pronto em cerca de')
      return true
    })
    mail.restore()
  })

  test('a refunded order e-mails the payer', async ({ client }) => {
    const mails = mail.fake()
    const { store, carne } = await onlinePaymentStore()
    const manager = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: { token: 't', installments: 1, paymentMethodId: 'visa' },
    })
    const order = await Order.findByOrFail('publicToken', token)
    await client.post(`/api/v1/stores/${store.id}/orders/${order.id}/cancel`).loginAs(manager)

    await runJob(RefundOrder, { orderId: order.id })

    mails.mails.assertQueued(OrderRefundNotification, (queued) => {
      queued.message.assertTo(payer.email)
      queued.message.assertSubject(`Reembolso do pedido #${order.number} · ${store.name}`)
      return true
    })
    mail.restore()
  })

  test('a refund that failed halfway and was retried e-mails everything that went back', async ({
    client,
    assert,
    cleanup,
  }) => {
    const mails = mail.fake()
    // Even when an assertion fails (a fake left behind keeps the run from ending).
    cleanup(() => mail.restore())
    const { store, carne } = await onlinePaymentStore()
    const manager = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: { token: 't', installments: 1, paymentMethodId: 'visa' },
    })
    const order = await Order.findByOrFail('publicToken', token)
    // A second approved charge of the same order (items added, charged on the machine).
    const machine = await Payment.create({
      orderId: order.id,
      storeId: store.id,
      gateway: 'mercado_pago',
      method: PaymentMethod.POINT,
      gatewayPaymentId: 'ORD-MACHINE',
      status: PaymentAttemptStatus.APPROVED,
      statusDetail: 'accredited',
      amount: 5,
      fee: 0,
    })
    await client.post(`/api/v1/stores/${store.id}/orders/${order.id}/cancel`).loginAs(manager)

    // The card goes back; the machine's charge fails this time.
    const refund = fake.refundOrder.bind(fake)
    let machineDown = true
    fake.refundOrder = async (accessToken, orderId) => {
      if (orderId === machine.gatewayPaymentId && machineDown) {
        throw new AppException('down', 502, 'E_PAYMENT_PROVIDER')
      }
      return refund(accessToken, orderId)
    }
    await assert.rejects(() => runJob(RefundOrder, { orderId: order.id }))
    mails.mails.assertNoneQueued()
    machineDown = false
    await runJob(RefundOrder, { orderId: order.id })

    const total = money(Number(carne.price) + 5)
    mails.mails.assertQueued(OrderRefundNotification, (queued) => {
      queued.message.assertTo(payer.email)
      queued.message.assertHtmlIncludes(formatMoney(total))
      return true
    })
  })

  test('payment is refused (nothing charged) when the stock ran out after ordering', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    store.inventoryEnabled = true
    await store.save()
    const ovo = await Ingredient.create({
      storeId: store.id,
      name: 'Ovo',
      unit: 'un',
      stockQuantity: 1,
      minStock: 0,
    })
    await carne.related('ingredients').attach({ [ovo.id]: { quantity: 1 } })
    const manager = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)

    // Online order waits for its Pix (stock is taken only once paid)…
    const token = await placeOrder(client, store.slug, carne.id)
    // …meanwhile the counter sells the last egg.
    const pos = await client
      .post(`/api/v1/stores/${store.id}/orders`)
      .json({ customer: { name: 'Balcão' }, lines: [{ itemId: carne.id, quantity: 1 }] })
      .loginAs(manager)
    pos.assertStatus(200)

    const pay = await client
      .post(`/api/v1/public/orders/${token}/payments`)
      .json({ method: 'pix', payer })

    pay.assertStatus(422)
    pay.assertBodyContains({ code: 'E_OUT_OF_STOCK' })
    assert.lengthOf(fake.created, 0, 'nothing charged')
  })

  test('card: debit or credit and the payer document go on the Mercado Pago order', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: {
        token: 'tk',
        installments: 1,
        paymentMethodId: 'debelo',
        paymentTypeId: 'debit_card',
        identification: { type: 'CPF', number: '12345678909' },
      },
    })

    const sent = fake.created[0].input
    assert.deepInclude(sent.transactions.payments[0].payment_method, {
      id: 'debelo',
      type: 'debit_card',
      token: 'tk',
      installments: 1,
    })
    assert.deepEqual(sent.payer.identification, { type: 'CPF', number: '12345678909' })
    const order = await Order.findByOrFail('publicToken', token)
    assert.equal(sent.external_reference, order.id)
  })

  test('an attempt from before the Orders API still settles and refunds there', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    const manager = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    const token = await placeOrder(client, store.slug, carne.id)
    const order = await Order.findByOrFail('publicToken', token)
    // A Pix created on the Payments API (numeric id) before the switch.
    await Payment.create({
      orderId: order.id,
      storeId: store.id,
      gateway: 'mercado_pago',
      method: 'pix',
      gatewayPaymentId: '987',
      status: 'pending',
      amount: order.total,
      payerEmail: payer.email,
    })
    fake.legacyPayments.set('987', {
      id: 987,
      status: 'approved',
      status_detail: 'accredited',
      external_reference: order.id,
    })

    const webhook = await client
      .post(`/api/v1/webhooks/mercado-pago/${store.id}`)
      .header('x-signature', signature('987', 'req-legacy'))
      .header('x-request-id', 'req-legacy')
      .json({ type: 'payment', data: { id: '987' } })
    webhook.assertStatus(200)
    await order.refresh()
    assert.equal(order.paymentStatus, 'paid')

    await client.post(`/api/v1/stores/${store.id}/orders/${order.id}/cancel`).loginAs(manager)
    await runJob(RefundOrder, { orderId: order.id })
    assert.deepEqual(fake.refunds, ['987'])
  })

  test('3-D Secure: the bank challenge is shown, then the payer returning settles it', async ({
    client,
    assert,
  }) => {
    const { store, carne, queijo } = await onlinePaymentStore()
    const card = { token: 'challenge', installments: 1, paymentMethodId: 'master' }

    const token = await placeOrder(client, store.slug, carne.id, 'card')
    const pay = await client
      .post(`/api/v1/public/orders/${token}/payments`)
      .json({ method: 'card', payer, card })
    pay.assertBodyContains({
      data: {
        status: 'pending_payment',
        paymentStatus: 'pending',
        payment: {
          status: 'pending',
          statusDetail: 'pending_challenge',
          challenge: { url: 'https://3ds.mp/challenge/ORD1001' },
        },
      },
    })
    assert.deepEqual(fake.created[0].input.config, {
      online: {
        transaction_security: { validation: 'on_fraud_risk', liability_shift: 'required' },
      },
    })
    // Mercado Pago gives the payer 40 minutes.
    const attempt = await Payment.findByOrFail('gatewayPaymentId', 'ORD1001')
    assert.closeTo(attempt.expiresAt!.diffNow('minutes').minutes, 40, 1)

    // Nothing new yet: syncing keeps the challenge.
    const early = await client.post(`/api/v1/public/orders/${token}/payments/sync`)
    early.assertBodyContains({
      data: { payment: { challenge: { url: 'https://3ds.mp/challenge/ORD1001' } } },
    })

    fake.approve('ORD1001')
    const done = await client.post(`/api/v1/public/orders/${token}/payments/sync`)
    done.assertBodyContains({
      data: {
        status: 'received',
        paymentStatus: 'paid',
        payment: { status: 'approved', challenge: null },
      },
    })

    // A challenge the bank refuses: the order can be paid again.
    const refusedToken = await placeOrder(client, store.slug, queijo.id, 'card')
    await client
      .post(`/api/v1/public/orders/${refusedToken}/payments`)
      .json({ method: 'card', payer, card })
    fake.failChallenge('ORD1002')
    const refused = await client.post(`/api/v1/public/orders/${refusedToken}/payments/sync`)
    refused.assertBodyContains({
      data: {
        status: 'pending_payment',
        paymentStatus: 'failed',
        payment: { status: 'rejected', statusDetail: 'cc_rejected_3ds_challenge', challenge: null },
      },
    })
  })

  test('a "payment" notice without an attempt only pays legacy Checkout Pro orders', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    const token = await placeOrder(client, store.slug, carne.id)
    const order = await Order.findByOrFail('publicToken', token)
    // Mercado Pago may also announce the payment behind an Orders API order.
    fake.legacyPayments.set('555', {
      id: 555,
      status: 'approved',
      status_detail: 'accredited',
      external_reference: order.id,
    })

    await client
      .post(`/api/v1/webhooks/mercado-pago/${store.id}`)
      .header('x-signature', signature('555', 'req-555'))
      .header('x-request-id', 'req-555')
      .json({ type: 'payment', data: { id: '555' } })

    await order.refresh()
    assert.equal(order.status, 'pending_payment', 'its own attempt settles it, not this notice')
  })

  test('card fee: the manager sets it and the menu and the checkout show it', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    const manager = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)

    const settings = await client
      .put(`/api/v1/stores/${store.id}/payment-settings`)
      .json({ cardFeeEnabled: true, cardCreditFeePercent: 4.99, cardDebitFeePercent: 1.99 })
      .loginAs(manager)
    settings.assertStatus(200)
    settings.assertBodyContains({
      data: { cardFeeEnabled: true, cardCreditFeePercent: 4.99, cardDebitFeePercent: 1.99 },
    })

    const menu = await client.get(`/api/v1/public/menu/${store.slug}`)
    assert.deepEqual(menu.body().data.store.cardFees, { credit: 4.99, debit: 1.99 })
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    const order = await client.get(`/api/v1/public/orders/${token}`)
    assert.deepEqual(order.body().data.checkout.cardFees, { credit: 4.99, debit: 1.99 })

    // Turned off, the percentages stay saved but nobody pays them.
    await client
      .put(`/api/v1/stores/${store.id}/payment-settings`)
      .json({ cardFeeEnabled: false })
      .loginAs(manager)
    const off = await client.get(`/api/v1/public/menu/${store.slug}`)
    assert.isNull(off.body().data.store.cardFees)
    await store.refresh()
    assert.equal(store.cardDebitFeePercent, 1.99)
  })

  test('card fee: out of range percentages are refused, and attendants cannot set it', async ({
    client,
  }) => {
    const { store } = await onlinePaymentStore()
    const manager = await createUser()
    const attendant = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    await linkUser(store, attendant, StoreRole.ATTENDANT)

    const tooHigh = await client
      .put(`/api/v1/stores/${store.id}/payment-settings`)
      .json({ cardFeeEnabled: true, cardCreditFeePercent: 25 })
      .loginAs(manager)
    tooHigh.assertStatus(422)
    const denied = await client
      .put(`/api/v1/stores/${store.id}/payment-settings`)
      .json({ cardFeeEnabled: true, cardCreditFeePercent: 3 })
      .loginAs(attendant)
    denied.assertStatus(403)
  })

  test('card fee: charged on top by card type, kept apart from what the order received', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    store.merge({ cardFeeEnabled: true, cardCreditFeePercent: 5, cardDebitFeePercent: 2 })
    await store.save()
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    const order = await Order.findByOrFail('publicToken', token)
    const debitFee = Math.round(order.total * 2) / 100

    const pay = await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: {
        token: 'tk',
        installments: 1,
        paymentMethodId: 'debelo',
        paymentTypeId: 'debit_card',
      },
      amount: order.total + debitFee,
    })
    pay.assertStatus(200)
    assert.equal(Number(fake.created[0].input.total_amount), order.total + debitFee)
    assert.deepInclude(pay.body().data.payment, { amount: order.total, fee: debitFee })

    // Paid: the receipt holds the order's amount and the fee apart.
    await order.refresh()
    assert.equal(order.paymentStatus, 'paid')
    assert.equal(order.amountPaid, order.total)
    await order.load('receipts')
    assert.deepInclude(order.receipts[0].serialize(), { amount: order.total, fee: debitFee })
  })

  test('card fee: a changed total is refused before charging; Pix never pays it', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    store.merge({ cardFeeEnabled: true, cardCreditFeePercent: 5, cardDebitFeePercent: 2 })
    await store.save()
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    const order = await Order.findByOrFail('publicToken', token)

    // The page showed the debit total, the card form says credit.
    const stale = await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: {
        token: 'tk',
        installments: 1,
        paymentMethodId: 'master',
        paymentTypeId: 'credit_card',
      },
      amount: order.total + Math.round(order.total * 2) / 100,
    })
    stale.assertStatus(409)
    stale.assertBodyContains({ code: 'E_AMOUNT_CHANGED' })
    // A page that never showed the fee (no total sent) doesn't charge it either.
    const unseen = await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: {
        token: 'tk',
        installments: 1,
        paymentMethodId: 'master',
        paymentTypeId: 'credit_card',
      },
    })
    unseen.assertStatus(409)
    assert.lengthOf(fake.created, 0, 'nothing charged')

    const pix = await client
      .post(`/api/v1/public/orders/${token}/payments`)
      .json({ method: 'pix', payer, amount: order.total })
    pix.assertStatus(200)
    assert.equal(Number(fake.created[0].input.total_amount), order.total)
    assert.equal(pix.body().data.payment.fee, 0)
  })
  test('card fee: a charge Mercado Pago made as another card type goes back', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    store.merge({ cardFeeEnabled: true, cardCreditFeePercent: 5, cardDebitFeePercent: 2 })
    await store.save()
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    const order = await Order.findByOrFail('publicToken', token)
    const debitFee = Math.round(order.total * 2) / 100
    // The page said debit (and showed the debit total); Mercado Pago charged it as credit.
    fake.chargeCardAs = 'credit_card'

    const pay = await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: {
        token: 'tk',
        installments: 1,
        paymentMethodId: 'master',
        paymentTypeId: 'debit_card',
      },
      amount: order.total + debitFee,
    })
    pay.assertStatus(409)
    pay.assertBodyContains({ code: 'E_CARD_TYPE_CHANGED' })
    assert.deepEqual(fake.refunds, ['ORD1001'])
    const attempt = await Payment.query().where('orderId', order.id).firstOrFail()
    assert.equal(attempt.status, 'refunded')
    assert.equal(attempt.statusDetail, 'card_type_mismatch')
    await order.refresh()
    assert.equal(order.paymentStatus, 'pending')
    assert.equal(order.status, 'pending_payment')

    // Its webhook later doesn't pay the order either.
    await client
      .post(`/api/v1/webhooks/mercado-pago/${store.id}`)
      .header('x-signature', signature('ORD1001', 'req-mispriced'))
      .header('x-request-id', 'req-mispriced')
      .json({ type: 'order', action: 'order.processed', data: { id: 'ORD1001' } })
    await order.refresh()
    assert.equal(order.paymentStatus, 'pending')

    // Waiting for 3-D Secure: refused on the spot, no challenge to finish.
    const challenged = await client.post(`/api/v1/public/orders/${token}/payments`).json({
      method: 'card',
      payer,
      card: {
        token: 'challenge',
        installments: 1,
        paymentMethodId: 'master',
        paymentTypeId: 'debit_card',
      },
      amount: order.total + debitFee,
    })
    challenged.assertStatus(409)
    const waiting = await Payment.findByOrFail('gatewayPaymentId', 'ORD1002')
    assert.equal(waiting.status, 'rejected')
    assert.isNull(waiting.challengeUrl)
    // The bank approves it anyway: it never pays the order and goes back.
    fake.approve('ORD1002')
    await client
      .post(`/api/v1/webhooks/mercado-pago/${store.id}`)
      .header('x-signature', signature('ORD1002', 'req-mispriced-2'))
      .header('x-request-id', 'req-mispriced-2')
      .json({ type: 'order', action: 'order.processed', data: { id: 'ORD1002' } })
    await order.refresh()
    assert.equal(order.paymentStatus, 'pending')
    await runJob(RefundDuplicatePayment, { paymentId: waiting.id })
    assert.deepEqual(fake.refunds, ['ORD1001', 'ORD1002'])
    await waiting.refresh()
    assert.deepInclude(waiting.serialize(), {
      status: 'refunded',
      statusDetail: 'card_type_mismatch',
    })
  })

  test('card fee: an attempt first seen in its webhook splits the fee only while nothing was received', async ({
    client,
    assert,
  }) => {
    const { store, carne } = await onlinePaymentStore()
    store.merge({ cardFeeEnabled: true, cardCreditFeePercent: 5, cardDebitFeePercent: 0 })
    await store.save()
    const card = {
      token: 'tk',
      installments: 1,
      paymentMethodId: 'master',
      paymentTypeId: 'credit_card',
    }
    const withFee = (total: number) => total + Math.round(total * 5) / 100
    const webhook = (id: string, requestId: string) =>
      client
        .post(`/api/v1/webhooks/mercado-pago/${store.id}`)
        .header('x-signature', signature(id, requestId))
        .header('x-request-id', requestId)
        .json({ type: 'order', action: 'order.processed', data: { id } })
    // Mercado Pago charges, the answer is lost: no attempt here.
    fake.loseAnswer = true

    // Nothing received yet: the order is as it was priced, the rest is the fee.
    const token = await placeOrder(client, store.slug, carne.id, 'card')
    const order = await Order.findByOrFail('publicToken', token)
    const lost1 = await client
      .post(`/api/v1/public/orders/${token}/payments`)
      .json({ method: 'card', payer, card, amount: withFee(order.total) })
    lost1.assertStatus(504)
    await webhook('ORD1001', 'req-late-1')
    const recorded = await Payment.query().where('orderId', order.id).firstOrFail()
    assert.equal(recorded.amount, order.total)
    assert.equal(recorded.fee, withFee(order.total) - order.total)

    // Paid another way meanwhile and changed since: recorded whole, no fee to split.
    const other = await placeOrder(client, store.slug, carne.id, 'card')
    const changed = await Order.findByOrFail('publicToken', other)
    const charged = withFee(changed.total)
    const lost2 = await client
      .post(`/api/v1/public/orders/${other}/payments`)
      .json({ method: 'card', payer, card, amount: charged })
    lost2.assertStatus(504)
    changed.merge({
      total: changed.total + 10,
      amountPaid: changed.total + 10,
      paymentStatus: 'paid',
    })
    await changed.save()
    await webhook('ORD1002', 'req-late-2')
    const whole = await Payment.query().where('orderId', changed.id).firstOrFail()
    assert.equal(whole.amount, charged)
    assert.equal(whole.fee, 0)
  })
})
