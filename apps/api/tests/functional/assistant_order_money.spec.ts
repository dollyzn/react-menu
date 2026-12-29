import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import AssistantModels from '#assistant/models'
import { say } from '#assistant/scripted_model'
import Order from '#models/order'
import { counterChat, errorOf, outputOf, outputsByTool, previewOf } from '#tests/helpers/assistant'
import { emptyDatabase } from '#tests/helpers/database'
import { createMenuStore } from '#tests/helpers/fixtures'

/** Pipo and an order's money: discount, surcharge, "pagar depois" and receiving it. */

const yesterday = () => DateTime.now().setZone('America/Sao_Paulo').minus({ days: 1 }).toISODate()!
const percent = (value: number, reason?: string) => ({ type: 'percent', value, reason })
const reais = (value: number, reason?: string) => ({ type: 'amount', value, reason })

test.group('Store assistant and the money of an order', (group) => {
  group.each.setup(() => emptyDatabase)
  group.each.teardown(() => app.container.restore(AssistantModels))

  test('a discount and a surcharge go on one card, as it showed; zero takes them off', async ({
    client,
    assert,
  }) => {
    const { manager, call, sell } = await counterChat(client)
    const order = await sell()
    const adjust = (change: object) =>
      call(say.tool('adjust_order_total', { number: order.number, ...change }), manager)

    const { stream, approve } = await adjust({
      discount: percent(10, 'Cliente antigo'),
      surcharge: reais(2, 'Embalagem'),
    })
    assert.deepInclude(previewOf(stream), {
      kind: 'adjust_order',
      before: { discount: 0, surcharge: 0, total: 36 },
      after: { discount: 3.6, surcharge: 2, total: 34.4 },
      discountReason: 'Cliente antigo',
      surchargeReason: 'Embalagem',
    })
    await order.refresh()
    assert.equal(order.total, 36)
    assert.include(outputOf(await approve()), { total: 34.4, discount: 3.6, surcharge: 2 })
    await order.refresh()
    assert.include(
      { total: order.total, by: order.manualDiscountById, and: order.surchargeById },
      { total: 34.4, by: manager.id, and: manager.id }
    )

    const same = await adjust({ surcharge: reais(2, 'Embalagem') })
    assert.isUndefined(previewOf(same.stream))
    assert.include(errorOf(same.stream), 'já está assim')

    // Only the discount goes: the surcharge stays.
    const off = await adjust({ discount: reais(0) })
    assert.deepInclude(previewOf(off.stream).after, { discount: 0, surcharge: 2, total: 38 })
    await off.approve()
    await order.refresh()
    assert.include(
      { total: order.total, discount: order.manualDiscount, surcharge: order.surcharge },
      { total: 38, discount: 0, surcharge: 2 }
    )
  })

  test("attendants keep to the store's limit; an order already paid takes no discount", async ({
    client,
    assert,
  }) => {
    const { store, manager, attendant, call, sell } = await counterChat(client)
    store.attendantDiscountLimit = 10
    await store.save()
    const order = await sell()
    const discount = (value: number, who = attendant) =>
      call(say.tool('adjust_order_total', { number: order.number, discount: percent(value) }), who)

    const over = await discount(20)
    assert.isUndefined(previewOf(over.stream))
    assert.include(errorOf(over.stream), 'até 10%')
    const within = await discount(10)
    assert.isUndefined(errorOf(await within.approve()))
    await order.refresh()
    assert.equal(order.total, 32.4)

    // The limit lowered between the card and the yes: checked again.
    await order.merge({ manualDiscount: 0, total: 36 }).save()
    const late = await discount(10)
    await store.merge({ attendantDiscountLimit: 0 }).save()
    assert.include(errorOf(await late.approve()), 'Só gerentes')

    // Everything off: free, so paid, and nothing changes it any more.
    const free = await discount(100, manager)
    assert.equal(previewOf(free.stream).after.total, 0)
    await free.approve()
    await order.refresh()
    assert.include({ total: order.total, paid: order.paymentStatus }, { total: 0, paid: 'paid' })
    const paid = await discount(5, manager)
    assert.include(errorOf(paid.stream), 'antes de receber')
  })

  test("a value changed since the card isn't overwritten", async ({ client, assert }) => {
    const { store, queijo, manager, call, sell } = await counterChat(client)
    const order = await sell()
    const { approve } = await call(
      say.tool('adjust_order_total', { number: order.number, discount: percent(50) }),
      manager
    )
    const added = await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/items`)
      .json({ lines: [{ itemId: queijo.id, quantity: 1 }] })
      .loginAs(manager)
    added.assertStatus(200)
    assert.match(errorOf(await approve())!, /mudou para R\$\s50,00/)
    await order.refresh()
    assert.include({ total: order.total, off: order.manualDiscount }, { total: 50, off: 0 })
  })

  test('"pagar depois" and handed over in one approval, without the phone leaving the store', async ({
    client,
    assert,
  }) => {
    const { attendant, call, sell, make } = await counterChat(client)
    const nameless = await sell()
    const missing = await call(say.tool('mark_pay_later', { number: nameless.number }), attendant)
    assert.isUndefined(previewOf(missing.stream))
    assert.include(errorOf(missing.stream), 'não tem o telefone')

    const order = await sell({ customer: { name: 'Ana', phone: '75999994521' } })
    const tool = say.tool('mark_pay_later', { number: order.number, deliver: true })
    const early = await call(tool, attendant)
    assert.include(errorOf(early.stream), 'ainda não está pronto')

    await make(order)
    const { stream, approve } = await call(tool, attendant)
    assert.deepInclude(previewOf(stream), {
      kind: 'pay_later',
      owed: 36,
      deliver: true,
      customerPhone: '•• 4521',
      extras: '1× Coca-Cola',
    })
    const done = await approve()
    assert.include(outputOf(done), { owed: 36, status: 'completed', notDelivered: null })
    for (const chunk of [...stream, ...done]) {
      assert.notInclude(JSON.stringify(chunk), '99999')
    }
    await order.refresh()
    assert.isNotNull(order.payLaterAt)
    assert.include(
      { by: order.payLaterById, status: order.status, received: order.amountPaid },
      { by: attendant.id, status: 'completed', received: 0 }
    )
  })

  test('the amount or who owes changed since the card: not marked', async ({ client, assert }) => {
    const { manager, call, sell } = await counterChat(client)
    const order = await sell({ customer: { name: 'Ana', phone: '75999994521' } })
    const mark = () => call(say.tool('mark_pay_later', { number: order.number }), manager)
    const first = await mark()
    await order.merge({ surcharge: 10, total: 46 }).save()
    assert.include(errorOf(await first.approve()), 'mudou depois do cartão')
    const second = await mark()
    await order.merge({ customerPhone: '5575988880000' }).save()
    assert.include(errorOf(await second.approve()), 'mudou depois do cartão')
    await order.refresh()
    assert.isNull(order.payLaterAt)

    const third = await mark()
    await third.approve()
    const again = await mark()
    assert.include(errorOf(again.stream), 'já está em "Pagar depois"')
  })

  test("managers read who owes and receive a customer's orders at once", async ({
    client,
    assert,
  }) => {
    const { manager, attendant, call, sell } = await counterChat(client)
    const owe = (name: string, phone: string) => sell({ payLater: true, customer: { name, phone } })
    const old = await owe('Ana', '75999994521')
    await Order.query().where('id', old.id).update({ business_date: yesterday() })
    const ana = await owe('Ana', '75999994521')
    const mariana = await owe('Mariana', '75988887777')

    const open = await call(say.tool('pay_later_open', { search: 'ana' }), manager)
    const found = outputsByTool(open.stream).get('pay_later_open')
    assert.include(found, { count: 3, total: 108, customers: 2 })
    const listed = found.debtors.find((debtor: any) => debtor.name === 'Ana')
    assert.deepEqual(listed.list, [
      { number: old.number, date: yesterday(), due: 36 },
      { number: ana.number, date: ana.businessDate.toISODate(), due: 36 },
    ])

    const denied = await call(
      say.tool('receive_pay_later', { customer: 'Ana', method: 'pix' }),
      attendant
    )
    assert.include(errorOf(denied.stream), 'Sem permissão')

    // "Ana" is Ana, not Mariana.
    const { stream, approve } = await call(
      say.tool('receive_pay_later', { customer: 'ana', method: 'pix' }),
      manager
    )
    assert.deepInclude(previewOf(stream), {
      kind: 'receive_pay_later',
      customerName: 'Ana',
      amount: 72,
      method: 'pix',
    })
    assert.lengthOf(previewOf(stream).orders, 2)
    // Another order since: it isn't on the card, so it stays open.
    const later = await owe('Ana', '75999994521')
    assert.include(outputOf(await approve()), { orders: 2, amount: 72 })
    const paid = await Order.query().where('paymentStatus', 'paid').select('id')
    assert.sameMembers(
      paid.map((order) => order.id),
      [old.id, ana.id]
    )
    assert.lengthOf(await db.from('order_receipts'), 2)
    await later.refresh()
    await mariana.refresh()
    assert.equal(later.amountPaid + mariana.amountPaid, 0)
  })

  test('only some orders, which customer when two match, and never twice', async ({
    client,
    assert,
  }) => {
    const { store, manager, call, sell } = await counterChat(client)
    const owe = (name: string, phone: string) => sell({ payLater: true, customer: { name, phone } })
    const first = await owe('Ana Souza', '75999994521')
    const second = await owe('Ana Souza', '75999994521')
    await owe('Ana Lima', '75988887777')
    const receive = (input: object) =>
      call(say.tool('receive_pay_later', { method: 'cash', ...input }), manager)
    const ref = (order: Order) => ({
      number: order.number,
      date: order.businessDate.toISODate()!,
    })

    const which = await receive({ customer: 'Ana' })
    assert.isUndefined(previewOf(which.stream))
    assert.include(errorOf(which.stream), 'Mais de um cliente')
    assert.include(errorOf(which.stream), 'Ana Lima (•• 7777)')
    const nobody = await receive({ customer: 'Pedro' })
    assert.include(errorOf(nobody.stream), 'Não achei fiado em aberto')
    const wrong = await receive({ customer: '4521', orders: [{ ...ref(first), number: 99 }] })
    assert.include(errorOf(wrong.stream), 'não tem o pedido #99')

    // The same order named twice is one.
    const card = await receive({ customer: '4521', orders: [ref(first), ref(first)] })
    assert.include(previewOf(card.stream), { customerName: 'Ana Souza', amount: 36 })
    // Received on the panel meanwhile, the same way.
    const panel = await client
      .post(`/api/v1/stores/${store.id}/orders/pay-later/receive`)
      .json({ orderIds: [first.id], method: 'cash', amount: 36 })
      .loginAs(manager)
    panel.assertStatus(200)
    assert.include(errorOf(await card.approve()), 'já foi recebido')
    assert.lengthOf(await db.from('order_receipts'), 1)
    await second.refresh()
    assert.equal(second.amountPaid, 0)
  })

  test('a name typed without accents is the customer, not a longer name', async ({
    client,
    assert,
  }) => {
    const { manager, call, sell } = await counterChat(client)
    const owe = (name: string, phone: string) => sell({ payLater: true, customer: { name, phone } })
    await owe('Márcia', '75999994521')
    await owe('Marciana', '75988887777')

    const card = await call(
      say.tool('receive_pay_later', { customer: 'marcia', method: 'pix' }),
      manager
    )
    assert.include(previewOf(card.stream), { customerName: 'Márcia', amount: 36 })
  })

  test("digits are the end of a phone: never an order's number, nor the middle of a phone", async ({
    client,
    assert,
  }) => {
    const { manager, call, sell } = await counterChat(client)
    const owe = (name: string, phone: string) => sell({ payLater: true, customer: { name, phone } })
    await owe('Ana', '75999994521')
    await owe('Bia', '75945218888')
    const joao = await owe('João', '75988887777')
    await Order.query().where('id', joao.id).update({ number: 521 })
    const receive = (customer: string) =>
      call(say.tool('receive_pay_later', { customer, method: 'cash', orders: [] }), manager)

    for (const digits of ['4521', '•• 4521', '(75) 99999-4521']) {
      const card = await receive(digits)
      assert.include(previewOf(card.stream), { customerName: 'Ana', amount: 36 }, digits)
    }
    const short = await receive('521')
    assert.isUndefined(previewOf(short.stream))
    assert.include(errorOf(short.stream), 'não diz qual é o cliente')
    const middle = await receive('94521888')
    assert.include(errorOf(middle.stream), 'Não achei fiado em aberto')
  })

  test('nobody else pays: a name inside another is asked, a corrected customer refused', async ({
    client,
    assert,
  }) => {
    const { manager, call, sell } = await counterChat(client)
    const order = await sell({
      payLater: true,
      customer: { name: 'Mariana', phone: '75988887777' },
    })
    const receive = (customer: string) =>
      call(say.tool('receive_pay_later', { customer, method: 'cash' }), manager)

    // Ana owes nothing.
    const ana = await receive('Ana')
    assert.isUndefined(previewOf(ana.stream))
    assert.include(errorOf(ana.stream), 'Parecido: Mariana (•• 7777)')

    const card = await receive('mari')
    assert.include(previewOf(card.stream), { customerName: 'Mariana', amount: 36 })
    await order.merge({ customerName: 'Bia', customerPhone: '5575999994521' }).save()
    assert.include(errorOf(await card.approve()), 'mudou depois do cartão')
    await order.refresh()
    assert.equal(order.amountPaid, 0)
  })

  test('a search adds up everyone it found, listed or not; an empty one is no search', async ({
    client,
    assert,
  }) => {
    const { manager, call, sell } = await counterChat(client)
    const first = await sell({ payLater: true, customer: { name: 'Silva', phone: '75999990000' } })
    const { id, ...row } = await db.from('orders').where('id', first.id).firstOrFail()
    await db.table('orders').multiInsert(
      Array.from({ length: 13 }, (_, index) => ({
        ...row,
        number: 500 + index,
        customer_name: `Silva ${index}`,
        customer_phone: `55759999911${10 + index}`,
        public_token: crypto.randomUUID(),
        idempotency_key: null,
      }))
    )
    await sell({ payLater: true, customer: { name: 'Bia', phone: '75988887777' } })
    const open = async (search: string) => {
      const { stream } = await call(say.tool('pay_later_open', { search }), manager)
      return outputsByTool(stream).get('pay_later_open')
    }

    const silva = await open('silva')
    assert.include(silva, { count: 14, total: 14 * 36, customers: 14, search: 'silva' })
    assert.lengthOf(silva.debtors, 12)
    assert.include(await open(''), { count: 15, total: 15 * 36, customers: 15, search: null })
  })

  test("another store's debts and orders are never found", async ({ client, assert }) => {
    const { manager, call } = await counterChat(client)
    const other = await createMenuStore([manager])
    const theirs = await client
      .post(`/api/v1/stores/${other.store.id}/orders`)
      .json({
        payLater: true,
        customer: { name: 'Ana', phone: '75999994521' },
        lines: [{ itemId: other.carne.id, quantity: 1 }],
      })
      .loginAs(manager)
    const { number } = theirs.body().data
    const open = await call(say.tool('pay_later_open', { search: 'Ana' }), manager)
    assert.equal(outputsByTool(open.stream).get('pay_later_open').count, 0)
    for (const tool of [
      say.tool('adjust_order_total', { number, discount: percent(10) }),
      say.tool('mark_pay_later', { number }),
      say.tool('receive_pay_later', { customer: 'Ana', method: 'cash' }),
    ]) {
      const { stream } = await call(tool, manager)
      assert.isUndefined(previewOf(stream))
      assert.include(errorOf(stream), 'Não achei')
    }
  })
})
