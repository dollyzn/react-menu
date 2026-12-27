import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import AssistantModels from '#assistant/models'
import { say, type StreamPart } from '#assistant/scripted_model'
import { receivePayment } from '#assistant/tools/counter'
import OrderChannel from '#enums/order_channel'
import PaymentMethod from '#enums/payment_method'
import StoreRole from '#enums/store_role'
import Order from '#models/order'
import OrderCancelRequest from '#models/order_cancel_request'
import StorePartner from '#models/store_partner'
import type User from '#models/user'
import OrderService from '#services/order_service'
import {
  answer,
  ask,
  type Chunk,
  outputsByTool,
  setupAssistant,
  streamOf,
} from '#tests/helpers/assistant'
import { emptyDatabase } from '#tests/helpers/database'
import { createMenuStore } from '#tests/helpers/fixtures'

/** Pipo at the counter: the kitchen's queue, ready, received, handed over. */

const previewOf = (stream: Chunk[]) => stream.find((chunk) => chunk.type === 'data-approval')?.data
const errorOf = (stream: Chunk[]) =>
  stream.find((chunk) => chunk.type === 'tool-output-error')?.errorText as string | undefined

async function setup(client: any) {
  const menu = await setupAssistant()
  const chat = (body: object, who: User) =>
    streamOf(client.post(`/api/v1/stores/${menu.store.id}/assistant/chat`).json(body).loginAs(who))
  /** One tool call: its stream, and the answer to its card. */
  const call = async (tool: StreamPart[], who: User) => {
    menu.turns.push(tool)
    const body = ask('Pedido')
    const stream = await chat(body, who)
    return { stream, approve: () => chat(answer(body.id, stream, true), who) }
  }
  /** An order from the POS: two "Pastel de Carne" and a Coca-Cola (R$ 36), unpaid by default. */
  const sell = async (extra: object = {}) => {
    const response = await client
      .post(`/api/v1/stores/${menu.store.id}/orders`)
      .json({
        customer: { name: 'Ana' },
        lines: [
          { itemId: menu.carne.id, quantity: 2, notes: 'bem passado' },
          { itemId: menu.coca.id, quantity: 1 },
        ],
        ...extra,
      })
      .loginAs(menu.manager)
    response.assertStatus(200)
    return await Order.findOrFail(response.body().data.id)
  }
  const make = async (order: Order) => {
    const lines = await order.related('items').query().where('requiresPreparation', true)
    const orders = await app.container.make(OrderService)
    await orders.prepareUnits(
      menu.store.id,
      lines.map((line) => ({ lineId: line.id, quantity: line.quantity })),
      menu.cook
    )
    await order.refresh()
  }
  return { ...menu, call, sell, make }
}

test.group('Store assistant at the counter', (group) => {
  group.each.setup(() => emptyDatabase)
  group.each.teardown(() => app.container.restore(AssistantModels))

  test("managers read the kitchen's queue; attendants don't, but open orders of their board", async ({
    client,
    assert,
  }) => {
    const { manager, attendant, call, sell } = await setup(client)
    const order = await sell({ notes: 'chego às 19h' })

    const queue = await call(say.tool('kitchen_queue', {}), manager)
    const data = outputsByTool(queue.stream).get('kitchen_queue')
    assert.include(data, { units: 2, total: 1 })
    assert.deepInclude(data.batches[0], {
      name: 'Pastel de Carne',
      quantity: 2,
      notes: 'bem passado',
      orderNotes: 'chego às 19h',
      orders: [
        {
          id: order.id,
          number: order.number,
          date: null,
          quantity: 2,
          partnerName: null,
          cancelRequested: false,
        },
      ],
    })

    const denied = await call(say.tool('kitchen_queue', {}), attendant)
    assert.include(errorOf(denied.stream), 'Sem permissão')

    const details = await call(say.tool('order_details', { number: order.number }), attendant)
    assert.include(outputsByTool(details.stream).get('order_details'), {
      customerName: 'Ana',
      amountDue: 36,
      notes: 'chego às 19h',
    })
  })

  test("attendants reach only today's board; managers the whole history", async ({
    client,
    assert,
  }) => {
    const { manager, attendant, call, sell } = await setup(client)
    const order = await sell()
    const yesterday = DateTime.now().setZone('America/Sao_Paulo').minus({ days: 1 }).toISODate()!
    const details = (date?: string) => say.tool('order_details', { number: order.number, date })

    await Order.query().where('id', order.id).update({ status: 'completed' })
    const gone = await call(details(), attendant)
    assert.include(errorOf(gone.stream), 'Sem permissão')
    // Not even the amount leaks in the refusal.
    assert.notInclude(JSON.stringify(gone.stream), '36')

    await Order.query().where('id', order.id).update({ business_date: yesterday })
    const old = await call(details(yesterday), attendant)
    assert.include(errorOf(old.stream), 'outros dias')
    const paying = { number: order.number, date: yesterday, method: 'cash' }
    const payment = await call(say.tool('receive_payment', paying), attendant)
    assert.include(errorOf(payment.stream), 'outros dias')
    assert.isUndefined(previewOf(payment.stream))

    const seen = await call(details(yesterday), manager)
    assert.equal(outputsByTool(seen.stream).get('order_details').total, 36)
  })

  test('an order is marked ready as the card showed, managers only', async ({ client, assert }) => {
    const { manager, attendant, call, sell } = await setup(client)
    const order = await sell()
    const tool = say.tool('mark_order_ready', { number: order.number })

    const denied = await call(tool, attendant)
    assert.isUndefined(previewOf(denied.stream))
    assert.include(errorOf(denied.stream), 'Sem permissão')

    const { stream, approve } = await call(tool, manager)
    // The drink never goes through the kitchen.
    assert.deepInclude(previewOf(stream), { kind: 'order_ready', items: '2× Pastel de Carne' })
    await order.refresh()
    assert.equal(order.status, 'received')

    const done = await approve()
    assert.deepEqual(done.find((chunk) => chunk.type === 'tool-output-available')?.output, {
      number: order.number,
      status: 'ready',
    })
    await order.refresh()
    assert.equal(order.status, 'ready')
    const moved = await db.from('order_status_histories').where('order_id', order.id).orderBy('id')
    assert.equal(moved.at(-1).user_id, manager.id)

    const again = await call(tool, manager)
    assert.include(errorOf(again.stream), 'já está pronto')
  })

  test('items added or made since the card stop "pronto"', async ({ client, assert }) => {
    const { store, queijo, manager, call, sell, make } = await setup(client)
    const order = await sell()
    const tool = say.tool('mark_order_ready', { number: order.number })

    const first = await call(tool, manager)
    const added = await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/items`)
      .json({ lines: [{ itemId: queijo.id, quantity: 1 }] })
      .loginAs(manager)
    added.assertStatus(200)
    assert.include(errorOf(await first.approve()), 'mudou depois do cartão')
    await order.refresh()
    assert.equal(order.status, 'received')

    const second = await call(tool, manager)
    await make(order)
    assert.include(errorOf(await second.approve()), 'já está pronto')
  })

  test('an attendant receives the payment and hands the order over in one approval', async ({
    client,
    assert,
  }) => {
    const { attendant, call, sell, make } = await setup(client)
    const order = await sell()
    const pay = { number: order.number, method: 'pix', deliver: true }

    // Still in the kitchen: nothing to approve.
    const early = await call(say.tool('receive_payment', pay), attendant)
    assert.isUndefined(previewOf(early.stream))
    assert.include(errorOf(early.stream), 'ainda não está pronto')

    await make(order)
    const unpaid = await call(say.tool('deliver_order', { number: order.number }), attendant)
    assert.isUndefined(previewOf(unpaid.stream))
    assert.match(errorOf(unpaid.stream)!, /Falta receber R\$\s36,00/)

    const { stream, approve } = await call(say.tool('receive_payment', pay), attendant)
    assert.deepInclude(previewOf(stream), {
      kind: 'receive_payment',
      method: 'pix',
      amount: 36,
      deliver: true,
      extras: '1× Coca-Cola',
    })
    const done = await approve()
    assert.include(done.find((chunk) => chunk.type === 'tool-output-available')?.output, {
      amount: 36,
      status: 'completed',
      notDelivered: null,
    })
    await order.refresh()
    assert.include(
      {
        status: order.status,
        paid: order.paymentStatus,
        how: order.counterMethod,
        by: order.paidById,
      },
      { status: 'completed', paid: 'paid', how: 'pix', by: attendant.id }
    )
  })

  test('a payment is recorded only for the amount on the card, and once', async ({
    client,
    assert,
  }) => {
    const { store, queijo, manager, call, sell } = await setup(client)
    const order = await sell()
    const tool = say.tool('receive_payment', { number: order.number, method: 'cash' })
    const receipts = () => db.from('order_receipts').where('order_id', order.id)

    const stale = await call(tool, manager)
    await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/items`)
      .json({ lines: [{ itemId: queijo.id, quantity: 1 }] })
      .loginAs(manager)
    assert.match(errorOf(await stale.approve())!, /mudou para R\$\s50,00/)
    assert.lengthOf(await receipts(), 0)

    // Received on the board meanwhile, even the same way: not a second time.
    const late = await call(tool, manager)
    const board = await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/payment`)
      .json({ method: 'cash', amount: 50 })
      .loginAs(manager)
    board.assertStatus(200)
    assert.include(errorOf(await late.approve()), 'já está pago')
    assert.lengthOf(await receipts(), 1)

    const paid = await call(tool, manager)
    assert.include(errorOf(paid.stream), 'já está pago')
  })

  test('no longer ready to hand over: nothing is received; if it slips after the payment, the answer says so', async ({
    client,
    assert,
  }) => {
    const { store, manager, call, sell, make } = await setup(client)
    const order = await sell()
    await make(order)
    const pay = { number: order.number, method: 'debit' as const, deliver: true }
    const { approve } = await call(say.tool('receive_payment', pay), manager)
    // The kitchen took one back.
    const [line] = await order.related('items').query().where('requiresPreparation', true)
    const orders = await app.container.make(OrderService)
    await orders.prepareUnits(store.id, [{ lineId: line.id, quantity: -1 }], manager)

    assert.include(errorOf(await approve()), 'ainda não está pronto')
    await order.refresh()
    assert.equal(order.amountPaid, 0)

    // Taken back between the payment and the hand-over: the money is in, the order stays.
    const output = await receivePayment.approval!.apply(
      pay,
      { store, user: manager, role: StoreRole.MANAGER },
      { orderId: order.id, amount: 36 }
    )
    assert.include(output, { amount: 36, status: 'preparing' })
    assert.isString((output as { notDelivered: string | null }).notDelivered)
    await order.refresh()
    assert.include(
      { paid: order.paymentStatus, status: order.status },
      { paid: 'paid', status: 'preparing' }
    )
  })

  test('once the money is in, a hand-over that breaks never reads as "not received"', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { attendant, call, sell, make } = await setup(client)
    const order = await sell()
    await make(order)
    const pay = { number: order.number, method: 'pix', deliver: true }
    const { approve } = await call(say.tool('receive_payment', pay), attendant)

    const complete = OrderService.prototype.complete
    cleanup(() => {
      OrderService.prototype.complete = complete
    })
    OrderService.prototype.complete = async () => {
      throw new Error('Connection terminated unexpectedly')
    }
    const done = await approve()
    assert.isUndefined(errorOf(done))
    const output = done.find((chunk) => chunk.type === 'tool-output-available')?.output
    assert.include(output, { amount: 36, status: 'ready' })
    // What broke stays in the log.
    assert.include(output.notDelivered, 'algo deu errado')
    await order.refresh()
    assert.include(
      { received: order.amountPaid, status: order.status },
      { received: 36, status: 'ready' }
    )
  })

  test('received on the board while Pipo waited for the order: refused, one receipt', async ({
    client,
    assert,
  }) => {
    const { manager, attendant, sell } = await setup(client)
    const order = await sell()
    const orders = await app.container.make(OrderService)
    // Read before the board's payment, as when both wait for the same order.
    const seen = await Order.findOrFail(order.id)
    await orders.markPaid(order, { counterMethod: 'cash', expected: 36 }, manager)
    const cash = { counterMethod: 'cash', expected: 36 } as const
    await assert.rejects(
      () => orders.markPaid(seen, { ...cash, refuseRepeat: true }, attendant),
      /já foi pago/
    )
    // The board's own repeat (a lost answer) is still a success.
    await orders.markPaid(await Order.findOrFail(order.id), cash, manager)
    assert.lengthOf(await db.from('order_receipts').where('order_id', order.id), 1)
  })

  test('"pagar depois" leaves unpaid, saying how much; a cancellation asked holds the order', async ({
    client,
    assert,
  }) => {
    const { store, carne, manager, attendant, call, sell, make } = await setup(client)
    const order = await sell({
      payLater: true,
      customer: { name: 'Ana', phone: '75999990000' },
    })
    await make(order)
    const { stream, approve } = await call(
      say.tool('deliver_order', { number: order.number }),
      attendant
    )
    assert.deepInclude(previewOf(stream), {
      kind: 'deliver_order',
      owed: 36,
      extras: '1× Coca-Cola',
    })
    // A surcharge added since: it would leave owing more than the card says.
    const surcharge = (value: number | null) =>
      client
        .put(`/api/v1/stores/${store.id}/orders/${order.id}/surcharge`)
        .json({ surcharge: value ? { type: 'amount', value } : null })
        .loginAs(manager)
    const added = await surcharge(10)
    added.assertStatus(200)
    assert.include(errorOf(await approve()), 'mudou depois do cartão')
    await surcharge(null)
    const again = await call(say.tool('deliver_order', { number: order.number }), attendant)
    await again.approve()
    await order.refresh()
    assert.include(
      { received: order.amountPaid, status: order.status },
      { received: 0, status: 'completed' }
    )

    // A partner's order: never paid at the counter, and held while a manager decides.
    const partner = await StorePartner.create({
      storeId: store.id,
      name: 'Açaí da Praça',
      commissionType: 'percent',
      commissionValue: 10,
      commissionUpdatedAt: DateTime.now(),
      cancelPolicy: 'never',
      catalogMode: 'all',
    })
    const orders = await app.container.make(OrderService)
    const sold = await orders.create(
      store.id,
      {
        channel: OrderChannel.PARTNER,
        paymentMethod: PaymentMethod.COUNTER,
        customer: { name: 'Bia' },
        lines: [{ itemId: carne.id, quantity: 1 }],
        partnerId: partner.id,
      },
      manager
    )
    const cash = await call(
      say.tool('receive_payment', { number: sold.number, method: 'cash' }),
      manager
    )
    assert.include(errorOf(cash.stream), 'maquininha do parceiro')

    await Order.query()
      .where('id', sold.id)
      .update({ payment_status: 'paid', amount_paid: sold.total, status: 'ready' })
    await OrderCancelRequest.create({
      storeId: store.id,
      orderId: sold.id,
      requestedById: manager.id,
      reason: 'Desistiu',
      status: 'pending',
    })
    const held = await call(say.tool('deliver_order', { number: sold.number }), attendant)
    assert.isUndefined(previewOf(held.stream))
    assert.include(errorOf(held.stream), 'pedido de cancelamento')
  })

  test('the queue keeps apart orders of the same number and batches of the same item', async ({
    client,
    assert,
  }) => {
    const { manager, call, sell } = await setup(client)
    const yesterday = DateTime.now().setZone('America/Sao_Paulo').minus({ days: 1 }).toISODate()!
    const left = await sell()
    await Order.query().where('id', left.id).update({ business_date: yesterday, number: 2 })
    for (let index = 0; index < 5; index++) await sell()

    const { stream } = await call(say.tool('kitchen_queue', {}), manager)
    const { batches, units } = outputsByTool(stream).get('kitchen_queue')
    assert.equal(units, 12)
    assert.isAbove(batches.length, 1)
    assert.equal(new Set(batches.map((batch: any) => batch.key)).size, batches.length)
    const twos = batches
      .flatMap((batch: any) => batch.orders)
      .filter((order: any) => order.number === 2)
    assert.sameMembers(
      twos.map((order: any) => order.date),
      [yesterday, null]
    )
  })

  test('a card approved after midnight still acts on the order it showed', async ({
    client,
    assert,
  }) => {
    const { manager, attendant, call, sell, make } = await setup(client)
    const yesterday = DateTime.now().setZone('America/Sao_Paulo').minus({ days: 1 }).toISODate()!
    const ana = await sell()
    await make(ana)
    const pay = { number: ana.number, method: 'cash', deliver: true }
    const card = await call(say.tool('receive_payment', pay), attendant)
    const gone = await sell({ customer: { name: 'Caio' } })
    const cancel = await call(say.tool('cancel_order', { number: gone.number }), manager)

    // The day turned: the same numbers are now other people's orders.
    for (const [order, name] of [
      [ana, 'Bia'],
      [gone, 'Davi'],
    ] as const) {
      const next = await sell({ customer: { name } })
      await Order.query().where('id', order.id).update({ business_date: yesterday })
      await Order.query().where('id', next.id).update({ number: order.number })
    }

    const done = await card.approve()
    assert.isUndefined(errorOf(done))
    // The card isn't drawn again.
    assert.isUndefined(previewOf(done))
    assert.isUndefined(errorOf(await cancel.approve()))
    const states = await Order.query().orderBy('createdAt')
    assert.deepEqual(
      states.map((order) => [order.customerName, order.status, order.amountPaid]),
      [
        ['Ana', 'completed', 36],
        ['Caio', 'cancelled', 0],
        ['Bia', 'received', 0],
        ['Davi', 'received', 0],
      ]
    )
  })

  test('only drinks, held for the machine: paid in cash and taken at once', async ({
    client,
    assert,
  }) => {
    const { coca, attendant, call, sell } = await setup(client)
    const drinks = await sell({ lines: [{ itemId: coca.id, quantity: 1 }] })
    const pastry = await sell()
    await Order.query().whereIn('id', [drinks.id, pastry.id]).update({ status: 'pending_payment' })
    const pay = (order: Order) =>
      say.tool('receive_payment', { number: order.number, method: 'cash', deliver: true })

    const kitchen = await call(pay(pastry), attendant)
    assert.isUndefined(previewOf(kitchen.stream))
    assert.include(errorOf(kitchen.stream), 'receba sem entregar')

    const { stream, approve } = await call(pay(drinks), attendant)
    assert.deepInclude(previewOf(stream), { toKitchen: false, deliver: true, amount: 6 })
    assert.isUndefined(errorOf(await approve()))
    await drinks.refresh()
    assert.include(
      { status: drinks.status, paid: drinks.amountPaid },
      { status: 'completed', paid: 6 }
    )
  })

  test("another store's order is never found by its number", async ({ client, assert }) => {
    const { manager, call } = await setup(client)
    const other = await createMenuStore()
    const orders = await app.container.make(OrderService)
    const theirs = await orders.create(
      other.store.id,
      {
        channel: OrderChannel.POS,
        paymentMethod: PaymentMethod.COUNTER,
        customer: { name: 'Deles' },
        lines: [{ itemId: other.carne.id, quantity: 1 }],
      },
      manager
    )
    for (const tool of [
      say.tool('order_details', { number: theirs.number }),
      say.tool('mark_order_ready', { number: theirs.number }),
      say.tool('receive_payment', { number: theirs.number, method: 'cash' }),
      say.tool('deliver_order', { number: theirs.number }),
    ]) {
      const { stream } = await call(tool, manager)
      assert.isUndefined(previewOf(stream))
      assert.include(errorOf(stream), 'Não achei o pedido')
    }
  })
})
