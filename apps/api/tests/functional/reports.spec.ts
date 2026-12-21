import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import StoreRole from '#enums/store_role'
import Ingredient from '#models/ingredient'
import Order from '#models/order'
import { createMenuStore, createUser, linkUser } from '#tests/helpers/fixtures'
import { emptyDatabase } from '#tests/helpers/database'

const customer = { name: 'Ana', phone: '11987654321' }
const today = () => DateTime.now().setZone('America/Sao_Paulo').toISODate()!

async function storeWithSales() {
  const menu = await createMenuStore()
  const manager = await createUser()
  await linkUser(menu.store, manager, StoreRole.MANAGER)
  // Pix needs the store's Mercado Pago account (never called here).
  menu.store.merge({
    inventoryEnabled: true,
    mercadoPagoAccessToken: 'TEST-token',
    mercadoPagoWebhookSecret: 'secret',
  })
  await menu.store.save()
  const massa = await Ingredient.create({
    storeId: menu.store.id,
    name: 'Massa',
    unit: 'un',
    stockQuantity: 100,
    minStock: 0,
  })
  await menu.carne.related('ingredients').attach({ [massa.id]: { quantity: 1 } })
  return { ...menu, manager, massa }
}

test.group('Sales reports', (group) => {
  group.each.setup(() => emptyDatabase)

  test('totals, best sellers, mixes and stock count only real sales', async ({
    client,
    assert,
  }) => {
    const { store, manager, carne, queijo, catupiry } = await storeWithSales()
    const publicOrder = (lines: object[], paymentMethod = 'counter') =>
      client
        .post(`/api/v1/public/menu/${store.slug}/orders`)
        .json({ customer, paymentMethod, lines })

    // Sales: 2 meat (+catupiry) at the counter online, 1 cheese at the POS.
    await publicOrder([{ itemId: carne.id, quantity: 2, addonIds: [catupiry.id] }])
    // Paid in Pix as it was sent from the POS.
    await client
      .post(`/api/v1/stores/${store.id}/orders`)
      .json({
        customer: { name: 'Balcão' },
        lines: [{ itemId: queijo.id, quantity: 1 }],
        counterMethod: 'pix',
      })
      .loginAs(manager)
    // Not sales: an unpaid Pix, and a cancelled order (its dough goes back).
    const pendingPix = await publicOrder([{ itemId: queijo.id, quantity: 5 }], 'pix')
    pendingPix.assertStatus(200)
    const toCancel = await publicOrder([{ itemId: carne.id, quantity: 3 }])
    const cancelled = await Order.findByOrFail('publicToken', toCancel.body().data.publicToken)
    await client.post(`/api/v1/stores/${store.id}/orders/${cancelled.id}/cancel`).loginAs(manager)
    // Never a sale, so not one lost either: a Pix cancelled before it was paid.
    const unpaid = await publicOrder([{ itemId: queijo.id, quantity: 4 }], 'pix')
    const expired = await Order.findByOrFail('publicToken', unpaid.body().data.publicToken)
    const dropped = await client
      .post(`/api/v1/stores/${store.id}/orders/${expired.id}/cancel`)
      .loginAs(manager)
    dropped.assertStatus(200)

    const response = await client
      .get(`/api/v1/stores/${store.id}/reports/sales`)
      .qs({ from: today(), to: today() })
      .loginAs(manager)

    response.assertStatus(200)
    const report = response.body().data
    const meat = 2 * (carne.price + catupiry.price)
    const revenue = meat + queijo.price
    assert.equal(report.summary.revenue, revenue)
    assert.equal(report.summary.orders, 2)
    assert.equal(report.summary.averageTicket, Math.round((revenue / 2) * 100) / 100)
    assert.equal(report.summary.units, 3)
    assert.deepEqual(report.summary.cancelled, { orders: 1, value: 3 * carne.price })
    assert.deepEqual(report.items[0], { name: carne.name, quantity: 2, revenue: meat })
    assert.deepEqual(report.addons, [
      { name: catupiry.name, quantity: 2, revenue: 2 * catupiry.price },
    ])
    assert.sameDeepMembers(report.channels, [
      { channel: 'online', orders: 1, revenue: meat },
      { channel: 'pos', orders: 1, revenue: queijo.price },
    ])
    // The counter split by how it was paid; the online one is still to be received.
    type PaymentRow = {
      method: string
      counterMethod: string | null
      paid: boolean
      orders: number
      revenue: number
    }
    const payments = report.payments as PaymentRow[]
    assert.sameDeepMembers(
      payments.map((row) => [row.method, row.counterMethod, row.paid, row.orders]),
      [
        ['counter', 'pix', true, 1],
        ['counter', null, false, 1],
      ]
    )
    assert.equal(payments.find((row) => row.counterMethod === 'pix')!.revenue, queijo.price)
    assert.equal(
      payments.reduce((sum, row) => sum + row.revenue, 0),
      revenue
    )
    assert.deepEqual(report.daily, [{ date: today(), orders: 2, revenue }])
    assert.lengthOf(report.hourly, 24)
    assert.equal(
      report.hourly.reduce((sum: number, hour: { orders: number }) => sum + hour.orders, 0),
      2
    )
    // 2 sold + 3 cancelled and put back = 2 net.
    assert.deepEqual(
      report.stock.map((row: { name: string; consumed: number }) => [row.name, row.consumed]),
      [['Massa', 2]]
    )
  })

  test('empty days are zeros, and the previous period is compared', async ({ client, assert }) => {
    const { store, manager } = await storeWithSales()
    const to = today()
    const from = DateTime.fromISO(to).minus({ days: 6 }).toISODate()!

    const response = await client
      .get(`/api/v1/stores/${store.id}/reports/sales`)
      .qs({ from, to })
      .loginAs(manager)

    const report = response.body().data
    assert.lengthOf(report.daily, 7)
    assert.equal(report.daily[0].date, from)
    assert.equal(report.period.days, 7)
    assert.equal(report.previousPeriod.to, DateTime.fromISO(from).minus({ days: 1 }).toISODate())
    assert.deepEqual(report.summary.previous, { orders: 0, revenue: 0 })
  })

  test('managers of the store only; periods are validated', async ({ client }) => {
    const { store, manager } = await storeWithSales()
    const attendant = await createUser()
    await linkUser(store, attendant, StoreRole.ATTENDANT)
    const other = await storeWithSales()
    const url = `/api/v1/stores/${store.id}/reports/sales`
    const day = today()

    const byAttendant = await client.get(url).qs({ from: day, to: day }).loginAs(attendant)
    const byOtherStore = await client.get(url).qs({ from: day, to: day }).loginAs(other.manager)
    const backwards = await client.get(url).qs({ from: day, to: '2020-01-01' }).loginAs(manager)
    const tooLong = await client
      .get(url)
      .qs({ from: '2020-01-01', to: '2021-06-01' })
      .loginAs(manager)

    byAttendant.assertStatus(403)
    byOtherStore.assertStatus(403)
    backwards.assertStatus(422)
    tooLong.assertStatus(422)
  })
})
