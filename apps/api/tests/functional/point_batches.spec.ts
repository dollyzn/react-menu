import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import app from '@adonisjs/core/services/app'
import AppException from '#exceptions/app_exception'
import StoreRole from '#enums/store_role'
import RefundDuplicatePayment from '#jobs/refund_duplicate_payment'
import SettlePointCharge from '#jobs/settle_point_charge'
import Notification from '#models/notification'
import Order from '#models/order'
import OrderReceipt from '#models/order_receipt'
import Payment from '#models/payment'
import PaymentService from '#services/payment_service'
import PointService from '#services/point_service'
import MercadoPagoClient from '#payments/mercado_pago_client'
import type { PointOrderInput } from '#payments/point'
import { emptyDatabase } from '#tests/helpers/database'
import { BALCAO, FakePoint, RESERVA, SECRET, TOKEN, signature } from '#tests/helpers/fake_point'
import { createMenuStore, createUser, linkUser } from '#tests/helpers/fixtures'
import { failJob, fakeQueue, runJob } from '#tests/helpers/queue'

type User = Awaited<ReturnType<typeof createUser>>

/** A model hook that throws the first time only. */
function failOnce() {
  let failed = false
  return () => {
    if (failed) return
    failed = true
    throw new Error('database down')
  }
}

/** ADR 0031: several "pagar depois" orders of a customer on one machine charge. */
test.group('Mercado Pago Point: several orders at once', (group) => {
  let fake: FakePoint
  group.each.setup(() => {
    fakeQueue()
  })
  group.each.setup(() => {
    fake = new FakePoint()
    app.container.swap(MercadoPagoClient, () => fake)
    return () => app.container.restore(MercadoPagoClient)
  })
  group.each.setup(() => emptyDatabase)

  async function setup(client: ApiClient) {
    const menu = await createMenuStore()
    menu.store.merge({ mercadoPagoAccessToken: TOKEN, mercadoPagoWebhookSecret: SECRET })
    await menu.store.save()
    const manager = await createUser()
    const attendant = await createUser()
    await linkUser(menu.store, manager, StoreRole.MANAGER)
    await linkUser(menu.store, attendant, StoreRole.ATTENDANT)
    const api = `/api/v1/stores/${menu.store.id}`
    const enabled = await client
      .post(`${api}/point/terminals`)
      .json({ terminalId: BALCAO, name: 'Balcão' })
      .loginAs(manager)
    enabled.assertStatus(200)

    /** A "pagar depois" order of colas (R$ 6 each: ready at once), handed over unless told not to. */
    const owed = async (
      quantity: number,
      { phone = '13999990000', deliver = true }: { phone?: string; deliver?: boolean } = {}
    ) => {
      const sent = await client
        .post(`${api}/orders`)
        .json({
          customer: { name: 'Maria', phone },
          lines: [{ itemId: menu.coca.id, quantity }],
          payLater: true,
        })
        .loginAs(attendant)
      sent.assertStatus(200)
      const id = sent.body().data.id as string
      if (deliver) {
        const done = await client.post(`${api}/orders/${id}/complete`).loginAs(attendant)
        done.assertStatus(200)
      }
      return id
    }
    const charge = (orderIds: string[], amount: number, user: User = manager, key?: string) => {
      const request = client.post(`${api}/point/batches`)
      if (key) request.header('idempotency-key', key)
      return request.json({ orderIds, amount, paymentType: 'debit_card' }).loginAs(user)
    }
    const webhook = (id: string, requestId = 'req-1') =>
      client
        .post(`/api/v1/webhooks/mercado-pago/${menu.store.id}`)
        .header('x-signature', signature(id, requestId))
        .header('x-request-id', requestId)
        .json({ type: 'order', action: 'order.processed', data: { id } })
    const cash = (orderId: string) =>
      client.post(`${api}/orders/${orderId}/payment`).json({ method: 'cash' }).loginAs(manager)
    return { ...menu, api, manager, attendant, owed, charge, webhook, cash }
  }

  const receiptsOf = async (orderId: string) => {
    const receipts = await OrderReceipt.query().where('orderId', orderId)
    return receipts.map(({ amount, paymentMethod, paymentId }) => ({
      amount,
      paymentMethod,
      paymentId,
    }))
  }
  const paymentStatuses = async (ids: string[]) => {
    const orders = await Order.query().whereIn('id', ids)
    return ids.map((id) => orders.find((order) => order.id === id)!.paymentStatus)
  }

  test('one charge for the sum; the approval, told twice, gives each order its receipt', async ({
    client,
    assert,
  }) => {
    const { owed, charge, webhook, api, manager, attendant } = await setup(client)
    const ids = [await owed(1), await owed(2), await owed(3)]

    const charged = await charge(ids, 36)
    const again = await charge([...ids].reverse(), 36)
    const listed = await client.get(`${api}/point/charges?check=1`).loginAs(attendant)

    charged.assertStatus(200)
    const id = charged.body().data.id as string
    charged.assertBodyContains({
      data: { status: 'pending', amount: 36, customerName: 'Maria', terminalName: 'Balcão' },
    })
    assert.sameDeepMembers(
      charged.body().data.orders.map((order: { id: string; amount: number }) => ({
        id: order.id,
        amount: order.amount,
      })),
      [
        { id: ids[0], amount: 6 },
        { id: ids[1], amount: 12 },
        { id: ids[2], amount: 18 },
      ]
    )
    again.assertBodyContains({ data: { id, resumed: true } })
    assert.lengthOf(fake.charges, 1)
    assert.equal(fake.charges[0].input.transactions.payments[0].amount, '36.00')
    assert.isTrue(fake.charges[0].input.external_reference.startsWith(`${id}_`))
    // The front of house sees it among the waiting ones, with no order of its own.
    assert.lengthOf(listed.body().data, 1)
    listed.assertBodyContains({ data: [{ id, order: null, customerName: 'Maria' }] })
    assert.lengthOf(listed.body().data[0].orders, 3)

    fake.set('ORD2001', 'processed', 'accredited')
    const told = await webhook('ORD2001', 'req-1')
    const toldAgain = await webhook('ORD2001', 'req-2')
    told.assertStatus(200)
    toldAgain.assertStatus(200)

    assert.deepEqual(await paymentStatuses(ids), ['paid', 'paid', 'paid'])
    assert.deepEqual(await receiptsOf(ids[0]), [
      { amount: 6, paymentMethod: 'point', paymentId: id },
    ])
    assert.deepEqual(await receiptsOf(ids[2]), [
      { amount: 18, paymentMethod: 'point', paymentId: id },
    ])
    // Not an order's own payment: nothing of one order could refund all of it.
    const order = await Order.findOrFail(ids[0])
    assert.isNull(order.mercadoPagoPaymentId)
    const shown = await client.get(`${api}/point/batches/${id}`).loginAs(manager)
    shown.assertBodyContains({ data: { status: 'approved' } })
    const after = await client.get(`${api}/point/charges`).loginAs(manager)
    assert.lengthOf(after.body().data, 0)
    const debts = await client.get(`${api}/orders/pay-later`).loginAs(manager)
    assert.lengthOf(debts.body().data, 0)
  })

  test('only handed over, unpaid "pagar depois" orders of one customer, for what they owe', async ({
    client,
    assert,
  }) => {
    const { owed, charge, cash, coca, api, attendant } = await setup(client)
    const first = await owed(1)
    const second = await owed(1)
    const onBoard = await owed(1, { deliver: false })
    const other = await owed(1, { phone: '13988887777' })
    const paid = await owed(1)
    await cash(paid)
    const plain = await client
      .post(`${api}/orders`)
      .json({ customer: { name: 'Maria' }, lines: [{ itemId: coca.id, quantity: 1 }] })
      .loginAs(attendant)

    const cases = [
      { response: await charge([first, onBoard], 12), status: 409, code: 'E_NOT_DELIVERED' },
      { response: await charge([first, other], 12), status: 422, code: 'E_MIXED_CUSTOMERS' },
      { response: await charge([first, paid], 6), status: 409, code: 'E_ALREADY_PAID' },
      {
        response: await charge([first, plain.body().data.id], 12),
        status: 422,
        code: 'E_NOT_PAY_LATER',
      },
      { response: await charge([first, second], 11), status: 409, code: 'E_AMOUNT_CHANGED' },
    ]
    const alone = await charge([first], 6)

    for (const { response, status, code } of cases) {
      response.assertStatus(status)
      response.assertBodyContains({ code })
    }
    alone.assertStatus(422)
    assert.lengthOf(fake.charges, 0)
    assert.lengthOf(await Payment.all(), 0)
  })

  test('while it waits, its orders are neither received nor charged; the machine is busy', async ({
    client,
    assert,
  }) => {
    const { owed, charge, cash, coca, api, manager, attendant } = await setup(client)
    const ids = [await owed(1), await owed(1)]
    const third = await owed(1)
    const charged = await charge(ids, 12)
    const plain = await client
      .post(`${api}/orders`)
      .json({ customer: { name: 'João' }, lines: [{ itemId: coca.id, quantity: 1 }] })
      .loginAs(attendant)

    const alone = await cash(ids[0])
    const together = await client
      .post(`${api}/orders/pay-later/receive`)
      .json({ orderIds: [ids[1], third], method: 'pix', amount: 12 })
      .loginAs(manager)
    const single = await client
      .post(`${api}/orders/${ids[0]}/point-charges`)
      .json({ paymentType: 'debit_card' })
      .loginAs(attendant)
    const overlapping = await charge([ids[0], third], 12)
    const busy = await client
      .post(`${api}/orders/${plain.body().data.id}/point-charges`)
      .json({ paymentType: 'debit_card' })
      .loginAs(attendant)

    for (const response of [alone, together, single]) {
      response.assertStatus(409)
      response.assertBodyContains({ code: 'E_CHARGE_WAITING' })
    }
    overlapping.assertStatus(409)
    busy.assertStatus(409)
    busy.assertBodyContains({ code: 'E_TERMINAL_BUSY' })
    assert.lengthOf(fake.charges, 1)

    // Taken back: they are free again, as they were.
    const cancelled = await client
      .post(`${api}/point/batches/${charged.body().data.id}/cancel`)
      .loginAs(manager)
    cancelled.assertBodyContains({ data: { status: 'expired' } })
    assert.equal(fake.orders.get('ORD2001')!.status, 'canceled')
    const received = await cash(ids[0])
    received.assertStatus(200)
  })

  test('two cashiers at once: overlapping charges never hold the same order twice', async ({
    client,
    assert,
  }) => {
    const { owed, charge } = await setup(client)
    const [a, b, c] = [await owed(1), await owed(1), await owed(1)]

    const responses = await Promise.all([charge([a, b], 12), charge([c, b], 12)])

    assert.sameMembers(
      responses.map((response) => response.status()),
      [200, 409]
    )
    assert.lengthOf(fake.charges, 1)
    assert.lengthOf(await Payment.all(), 1)
  })

  test('refused on the machine: every order stays open and can be charged again', async ({
    client,
    assert,
  }) => {
    const { owed, charge, webhook } = await setup(client)
    const ids = [await owed(1), await owed(2)]
    await charge(ids, 18)
    fake.set('ORD2001', 'failed', 'insufficient_amount')
    await webhook('ORD2001')

    assert.deepEqual(await paymentStatuses(ids), ['pending', 'pending'])
    const again = await charge(ids, 18)
    again.assertStatus(200)
    again.assertBodyContains({ data: { status: 'pending', resumed: false } })
    assert.lengthOf(fake.charges, 2)
  })

  test('approved late, with one received meanwhile: none is recorded, all of it goes back', async ({
    client,
    assert,
  }) => {
    const { owed, charge, webhook, cash, store, api, manager } = await setup(client)
    const ids = [await owed(1), await owed(2)]
    const charged = await charge(ids, 18)
    const id = charged.body().data.id as string
    // Its time ran out with no answer: the orders are free.
    await runJob(SettlePointCharge, { paymentId: id })
    const closed = await Payment.findOrFail(id)
    assert.equal(closed.status, 'expired')
    await cash(ids[0])

    fake.set('ORD2001', 'processed', 'accredited')
    await webhook('ORD2001', 'req-1')
    await webhook('ORD2001', 'req-2')
    // Approved, but it paid nothing: the screen is told.
    const shown = await client.get(`${api}/point/batches/${id}`).loginAs(manager)
    shown.assertBodyContains({ data: { status: 'approved', statusDetail: 'not_needed' } })
    await runJob(RefundDuplicatePayment, { paymentId: id })

    assert.deepEqual(fake.refunds, ['ORD2001'])
    assert.deepEqual(await paymentStatuses(ids), ['paid', 'pending'])
    assert.lengthOf(await receiptsOf(ids[1]), 0)
    const payment = await Payment.findOrFail(id)
    assert.equal(payment.status, 'refunded')

    // Told again after it went back: it stays so, and nothing is refunded twice.
    await webhook('ORD2001', 'req-3')
    await runJob(RefundDuplicatePayment, { paymentId: id })
    assert.deepEqual(fake.refunds, ['ORD2001'])
    assert.deepEqual(await paymentStatuses(ids), ['paid', 'pending'])

    // Should that refund give up, the managers are told what must go back.
    await failJob(RefundDuplicatePayment, { paymentId: id }, new Error('down'))
    const [told] = await Notification.query().where('storeId', store.id)
    assert.match(told.title, /18,00/)
    assert.include(told.body, 'ORD2001')
  })

  test('a lost webhook: the deadline job finds it paid', async ({ client, assert }) => {
    const { owed, charge } = await setup(client)
    const ids = [await owed(1), await owed(2)]
    const charged = await charge(ids, 18)
    fake.set('ORD2001', 'processed', 'accredited')

    await runJob(SettlePointCharge, { paymentId: charged.body().data.id })

    assert.deepEqual(await paymentStatuses(ids), ['paid', 'paid'])
    assert.deepEqual(fake.refunds, [])
  })

  test('no answer from Mercado Pago: the orders are free; a retry sends the same, a webhook finds it', async ({
    client,
    assert,
  }) => {
    const { owed, charge, webhook } = await setup(client)
    const ids = [await owed(1), await owed(2)]
    // Taken by Mercado Pago, but the answer is lost.
    const send = fake.createPointOrder.bind(fake)
    fake.createPointOrder = async (token: string, input: PointOrderInput, key: string) => {
      await send(token, input, key)
      throw new AppException('slow', 504, 'E_PAYMENT_PROVIDER_UNAVAILABLE')
    }
    const lost = await charge(ids, 18, undefined, 'batch-key-1')
    lost.assertStatus(504)
    const [saved] = await Payment.all()
    assert.equal(saved.statusDetail, 'no_answer')
    const firstDeadline = saved.expiresAt!.toMillis()
    // Sent again minutes later: a new deadline, which the first job leaves alone.
    await Payment.query()
      .where('id', saved.id)
      .update({ expiresAt: saved.expiresAt!.minus({ minutes: 8 }).toJSDate() })
    assert.equal(saved.status, 'rejected')
    assert.isNull(saved.gatewayPaymentId)
    const retried = await charge(ids, 18, undefined, 'batch-key-1')
    retried.assertStatus(504)
    assert.lengthOf(await Payment.all(), 1)
    assert.deepEqual(fake.charges[1], fake.charges[0])

    const resent = await Payment.findOrFail(saved.id)
    assert.isAtLeast(resent.expiresAt!.toMillis(), firstDeadline)

    // The customer paid it: the webhook is the first we hear of its id.
    fake.set('ORD2001', 'processed', 'accredited')
    await webhook('ORD2001')

    assert.deepEqual(await paymentStatuses(ids), ['paid', 'paid'])
    const found = await Payment.findOrFail(saved.id)
    assert.equal(found.gatewayPaymentId, 'ORD2001')
    assert.deepEqual(fake.refunds, [])
  })

  test('the receipts fail to be saved: it does not read as approved, and the next check pays', async ({
    client,
    assert,
  }) => {
    const { owed, charge, api, manager } = await setup(client)
    const ids = [await owed(1), await owed(2)]
    const charged = await charge(ids, 18)
    const id = charged.body().data.id as string
    fake.set('ORD2001', 'processed', 'accredited')
    const check = () => client.get(`${api}/point/batches/${id}?check=1`).loginAs(manager)

    OrderReceipt.before('create', failOnce())
    const failed = await check()
    failed.assertStatus(500)
    const waiting = await Payment.findOrFail(id)
    assert.equal(waiting.status, 'pending')
    assert.deepEqual(await paymentStatuses(ids), ['pending', 'pending'])

    const paid = await check()
    paid.assertBodyContains({ data: { status: 'approved', statusDetail: 'accredited' } })
    assert.deepEqual(await paymentStatuses(ids), ['paid', 'paid'])
  })

  test('an older answer written late never undoes an approval', async ({ client, assert }) => {
    const { owed, charge, webhook } = await setup(client)
    const ids = [await owed(1), await owed(2)]
    const charged = await charge(ids, 18)
    const stale = await Payment.findOrFail(charged.body().data.id)
    fake.set('ORD2001', 'processed', 'accredited')
    await webhook('ORD2001', 'req-1')

    const payments = await app.container.make(PaymentService)
    await payments.applyToBatch(stale, { status: 'pending', statusDetail: 'at_terminal' })
    await stale.refresh()
    assert.equal(stale.status, 'approved')

    // Even if it had been, the approval told again puts it right.
    await stale.merge({ status: 'expired' }).save()
    await webhook('ORD2001', 'req-2')
    await stale.refresh()
    assert.equal(stale.status, 'approved')
    assert.lengthOf(await receiptsOf(ids[0]), 1)
    assert.deepEqual(fake.refunds, [])
  })

  test('a waiting answer read before the cancel does not hold the orders again', async ({
    client,
    assert,
  }) => {
    const { owed, charge, cash, api, manager } = await setup(client)
    const ids = [await owed(1), await owed(2)]
    const charged = await charge(ids, 18)
    const stale = await Payment.findOrFail(charged.body().data.id)
    await client.post(`${api}/point/batches/${stale.id}/cancel`).loginAs(manager)

    const payments = await app.container.make(PaymentService)
    await payments.applyToBatch(stale, { status: 'pending', statusDetail: 'created' })

    assert.equal(stale.status, 'expired')
    const received = await cash(ids[0])
    received.assertStatus(200)
  })

  test('sent before, and Mercado Pago does not answer now: the retry still gets it back', async ({
    client,
    assert,
  }) => {
    const { owed, charge, store } = await setup(client)
    const ids = [await owed(1), await owed(2)]
    const sent = await charge(ids, 18, undefined, 'batch-key-3')
    fake.getOrder = async () => {
      throw new AppException('slow', 504, 'E_PAYMENT_PROVIDER_UNAVAILABLE')
    }

    // Past the middleware, whose stored answer may be gone.
    const point = await app.container.make(PointService)
    const retried = await point.chargeTogether(store, ids, 18, {
      paymentType: 'debit_card',
      idempotencyKey: 'batch-key-3',
    })

    assert.equal(retried.payment.id, sent.body().data.id)
    assert.isTrue(retried.resumed)
    assert.lengthOf(fake.charges, 1)
  })

  test('answer lost, paid, and the webhook fails: a retry reads it, never charges again', async ({
    client,
    assert,
  }) => {
    const { owed, charge, webhook } = await setup(client)
    const ids = [await owed(1), await owed(2)]
    const send = fake.createPointOrder.bind(fake)
    fake.createPointOrder = async (token: string, input: PointOrderInput, key: string) => {
      fake.createPointOrder = send
      await send(token, input, key)
      throw new AppException('slow', 504, 'E_PAYMENT_PROVIDER_UNAVAILABLE')
    }
    await charge(ids, 18, undefined, 'batch-key-2')
    fake.set('ORD2001', 'processed', 'accredited')
    OrderReceipt.before('create', failOnce())
    const failed = await webhook('ORD2001')
    failed.assertStatus(500)

    const retried = await charge(ids, 18, undefined, 'batch-key-2')

    retried.assertBodyContains({ data: { status: 'approved', resumed: true } })
    assert.lengthOf(fake.charges, 1)
    assert.deepEqual(await paymentStatuses(ids), ['paid', 'paid'])
  })

  test('sent again, its first deadline no longer closes it', async ({ client, assert }) => {
    const { owed, charge } = await setup(client)
    const charged = await charge([await owed(1), await owed(2)], 18)
    const payment = await Payment.findOrFail(charged.body().data.id)
    const deadline = payment.expiresAt!.toMillis()

    await runJob(SettlePointCharge, { paymentId: payment.id, deadline: deadline - 8 * 60_000 })
    await payment.refresh()
    assert.equal(payment.status, 'pending')

    await runJob(SettlePointCharge, { paymentId: payment.id, deadline })
    await payment.refresh()
    assert.equal(payment.status, 'expired')
  })

  test('cancelled while it is still being sent: refused, so the machine never keeps it alone', async ({
    client,
    assert,
  }) => {
    const { owed, charge, api, manager } = await setup(client)
    const ids = [await owed(1), await owed(2)]
    const send = fake.createPointOrder.bind(fake)
    let early: Awaited<ReturnType<typeof cancel>> | undefined
    const cancel = async () => {
      const [sending] = await Payment.all()
      return await client.post(`${api}/point/batches/${sending.id}/cancel`).loginAs(manager)
    }
    fake.createPointOrder = async (token: string, input: PointOrderInput, key: string) => {
      early = await cancel()
      const listed = await client.get(`${api}/point/charges`).loginAs(manager)
      listed.assertBodyContains({ data: [{ status: 'pending', statusDetail: 'sending' }] })
      return await send(token, input, key)
    }

    const charged = await charge(ids, 18)

    early!.assertStatus(409)
    early!.assertBodyContains({ code: 'E_CHARGE_SENDING' })
    charged.assertBodyContains({ data: { status: 'pending' } })
    const after = await cancel()
    after.assertStatus(200)
    assert.equal(fake.orders.get('ORD2001')!.status, 'canceled')
  })

  test('an order taken by a charge for several while its own was being sent: its own is taken back', async ({
    client,
    assert,
  }) => {
    const { owed, charge, api, attendant, manager } = await setup(client)
    const ids = [await owed(1), await owed(2)]
    await client
      .post(`${api}/point/terminals`)
      .json({ terminalId: RESERVA, name: 'Reserva' })
      .loginAs(manager)
    const on = (terminalId: string) => ({ terminalId, paymentType: 'debit_card' })
    const send = fake.createPointOrder.bind(fake)
    fake.createPointOrder = async (token: string, input: PointOrderInput, key: string) => {
      fake.createPointOrder = send
      const batch = await client
        .post(`${api}/point/batches`)
        .json({ orderIds: ids, amount: 18, ...on(RESERVA) })
        .loginAs(manager)
      batch.assertStatus(200)
      return await send(token, input, key)
    }

    const chargeOne = () =>
      client.post(`${api}/orders/${ids[0]}/point-charges`).json(on(BALCAO)).loginAs(attendant)
    // Mercado Pago doesn't answer the first cancel: the retry must not take it as resumed.
    const cancel = fake.cancelOrder.bind(fake)
    fake.cancelOrder = async () => {
      fake.cancelOrder = cancel
      throw new AppException('slow', 504, 'E_PAYMENT_PROVIDER_UNAVAILABLE')
    }
    const unanswered = await chargeOne()
    unanswered.assertStatus(504)
    const single = await chargeOne()

    single.assertStatus(409)
    single.assertBodyContains({ code: 'E_CHARGE_WAITING' })
    const [batch, own] = [fake.orders.get('ORD2001')!, fake.orders.get('ORD2002')!]
    assert.equal(batch.status, 'created')
    assert.equal(own.status, 'canceled')
    // The batch goes on as if the other had never been sent.
    const again = await charge(ids, 18)
    again.assertBodyContains({ data: { resumed: true, status: 'pending' } })
  })

  test("managers only, and never another store's orders or charges", async ({ client, assert }) => {
    const mine = await setup(client)
    const other = await setup(client)
    const ids = [await mine.owed(1), await mine.owed(1)]
    const byAttendant = await mine.charge(ids, 12, mine.attendant)
    const charged = await mine.charge(ids, 12)
    const batch = `/point/batches/${charged.body().data.id}`

    const refused = [
      byAttendant,
      await client.get(`${mine.api}${batch}`).loginAs(mine.attendant),
      await client.post(`${mine.api}${batch}/cancel`).loginAs(mine.attendant),
      await mine.charge(ids, 12, other.manager),
      await client.get(`${mine.api}${batch}`).loginAs(other.manager),
      await client.post(`${mine.api}${batch}/cancel`).loginAs(other.manager),
    ]
    // Through the other store's own path, neither exists.
    const notFound = [
      await other.charge(ids, 12),
      await client.get(`${other.api}${batch}`).loginAs(other.manager),
      await client.post(`${other.api}${batch}/cancel`).loginAs(other.manager),
      await client
        .post(`${other.api}${batch}/simulate`)
        .json({ approve: true })
        .loginAs(other.manager),
    ]

    const others = await client.get(`${other.api}/point/charges`).loginAs(other.manager)
    assert.lengthOf(others.body().data, 0)
    for (const response of refused) assert.include([403, 404], response.status())
    for (const response of notFound) response.assertStatus(404)
    const untouched = await Payment.findOrFail(charged.body().data.id)
    assert.equal(untouched.status, 'pending')
  })
})
