import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import StoreRole from '#enums/store_role'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import Category from '#models/category'
import Item from '#models/item'
import Order from '#models/order'
import { createItem, createMenuStore, createUser, linkUser } from '#tests/helpers/fixtures'
import { emptyDatabase } from '#tests/helpers/database'

const customer = { name: 'Ana', phone: '11987654321' }

type MenuItem = { name: string; popularToday: boolean; isNew: boolean }
const itemsOf = (body: { data: { categories: { items: MenuItem[] }[] } }) =>
  new Map(
    body.data.categories.flatMap((category) => category.items).map((item) => [item.name, item])
  )

test.group('Public menu badges', (group) => {
  group.each.setup(() => emptyDatabase)

  test('"Mais pedido hoje" counts only real sales of today, from three units', async ({
    client,
    assert,
  }) => {
    const { store, carne, queijo, coca } = await createMenuStore()
    const manager = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    const publicOrder = (lines: object[], paymentMethod = 'counter') =>
      client
        .post(`/api/v1/public/menu/${store.slug}/orders`)
        .json({ customer, paymentMethod, lines })

    // Sold: 4 meat, 2 cheese (too few). Not sales: an unpaid Pix of 9 colas, a cancelled one.
    await publicOrder([{ itemId: carne.id, quantity: 4 }])
    await publicOrder([{ itemId: queijo.id, quantity: 2 }])
    await publicOrder([{ itemId: coca.id, quantity: 9 }], 'pix')
    const toCancel = await publicOrder([{ itemId: queijo.id, quantity: 5 }])
    const cancelled = await Order.findByOrFail('publicToken', toCancel.body().data.publicToken)
    await client.post(`/api/v1/stores/${store.id}/orders/${cancelled.id}/cancel`).loginAs(manager)
    // Yesterday's sales don't count today (yesterday in São Paulo: after
    // 21:00 there, UTC is already on the next day).
    const yesterday = await publicOrder([{ itemId: queijo.id, quantity: 6 }])
    await Order.query()
      .where('publicToken', yesterday.body().data.publicToken)
      .update({
        businessDate: DateTime.now().setZone(BUSINESS_TIMEZONE).minus({ days: 1 }).toISODate(),
      })

    const menu = await client.get(`/api/v1/public/menu/${store.slug}`)
    menu.assertStatus(200)
    const items = itemsOf(menu.body())
    assert.isTrue(items.get('Pastel de Carne')!.popularToday)
    assert.isFalse(items.get('Pastel de Queijo')!.popularToday)
    assert.isFalse(items.get('Coca-Cola')!.popularToday)
  })

  test('"Novo" for items added lately, never the opening menu', async ({ client, assert }) => {
    const { store, carne } = await createMenuStore()
    // The store's menu was set up a month ago; one item came in this week.
    await Item.query()
      .whereIn('categoryId', (query) =>
        query.from('categories').where('store_id', store.id).select('id')
      )
      .update({ createdAt: DateTime.now().minus({ days: 30 }).toSQL() })
    const fresh = await createItem(await Category.findOrFail(carne.categoryId), {
      name: 'Pastel de Palmito',
      order: 9,
    })
    const menu = await client.get(`/api/v1/public/menu/${store.slug}`)
    const items = itemsOf(menu.body())
    assert.isTrue(items.get(fresh.name)!.isNew)
    assert.isFalse(items.get('Pastel de Carne')!.isNew)

    // A store whose whole menu was set up this week: nothing is "Novo".
    const other = await createMenuStore()
    const response = await client.get(`/api/v1/public/menu/${other.store.slug}`)
    const theirs = itemsOf(response.body())
    assert.isTrue([...theirs.values()].every((item) => !item.isNew))
  })
})
