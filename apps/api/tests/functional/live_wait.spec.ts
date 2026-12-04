import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import StoreRole from '#enums/store_role'
import KitchenEvent from '#models/kitchen_event'
import Order from '#models/order'
import OrderItem from '#models/order_item'
import { createMenuStore, createUser, linkUser } from '#tests/helpers/fixtures'
import { emptyDatabase } from '#tests/helpers/database'

const customer = { name: 'Ana', phone: '11987654321' }

test.group('Live wait time', (group) => {
  group.each.setup(() => emptyDatabase)

  test('the fixed estimate until the kitchen has a pace, then the queue at its pace plus frying', async ({
    client,
    assert,
  }) => {
    const { store, carne, coca } = await createMenuStore()
    store.merge({ pickupEtaMinutes: 20, fryMinutes: 5 })
    await store.save()
    const place = (lines: object[]) =>
      client
        .post(`/api/v1/public/menu/${store.slug}/orders`)
        .json({ customer, paymentMethod: 'counter', lines })

    // No history: the store's own number, said not to be live.
    const first = await place([{ itemId: carne.id, quantity: 3 }])
    assert.deepEqual(first.body().data.wait, { minutes: 20, live: false })
    const menu = await client.get(`/api/v1/public/menu/${store.slug}`)
    assert.deepEqual(menu.body().data.store.wait, { minutes: 20, live: false })

    // A week of taps, one pastry every 2 minutes.
    const start = DateTime.now().minus({ days: 1 })
    await KitchenEvent.createMany(
      Array.from({ length: 12 }, (_, index) => ({
        storeId: store.id,
        units: 1,
        createdAt: start.plus({ minutes: index * 2 }),
      }))
    )

    // The first order: its 3 pastries at 2 min + 5 of frying.
    const tracked = await client.get(`/api/v1/public/orders/${first.body().data.publicToken}`)
    assert.deepEqual(tracked.body().data.wait, { minutes: 11, live: true })
    // A second one waits for the first: 3 ahead + its 2.
    const second = await place([{ itemId: carne.id, quantity: 2 }])
    assert.deepEqual(second.body().data.wait, { minutes: 15, live: true })
    // A new order now: all 5 and one of its own.
    const wait = await client.get(`/api/v1/public/menu/${store.slug}/wait`)
    wait.assertStatus(200)
    assert.deepEqual(wait.body().data, { minutes: 17, live: true })
    // A bag: its 3 pastries after the 5 (the cola doesn't go to the kitchen).
    const bag = await client.get(
      `/api/v1/public/menu/${store.slug}/wait?lines=${carne.id}:3,${coca.id}:2`
    )
    assert.deepEqual(bag.body().data, { minutes: 21, live: true })
    const drinks = await client.get(`/api/v1/public/menu/${store.slug}/wait?lines=${coca.id}:2`)
    assert.deepEqual(drinks.body().data, { minutes: 0, live: true })
    const invalid = await client.get(`/api/v1/public/menu/${store.slug}/wait?lines=nope:0`)
    invalid.assertStatus(422)
    // Drinks only: nothing to make, nothing to wait for.
    const drink = await place([{ itemId: coca.id, quantity: 1 }])
    assert.isNull(drink.body().data.wait)

    // Closed: no "now", the fixed estimate.
    store.status = 'closed'
    await store.save()
    const closed = await client.get(`/api/v1/public/menu/${store.slug}/wait`)
    assert.deepEqual(closed.body().data, { minutes: 20, live: false })
  })

  test("another store's queue, pace and items never count", async ({ client, assert }) => {
    const { store, carne } = await createMenuStore()
    const other = await createMenuStore()
    store.merge({ pickupEtaMinutes: 20, fryMinutes: 5 })
    await store.save()
    // The other store is busy and has a pace; this one has neither.
    const start = DateTime.now().minus({ hours: 2 })
    await KitchenEvent.createMany(
      Array.from({ length: 12 }, (_, index) => ({
        storeId: other.store.id,
        units: 1,
        createdAt: start.plus({ minutes: index * 2 }),
      }))
    )
    const busy = await client.post(`/api/v1/public/menu/${other.store.slug}/orders`).json({
      customer,
      paymentMethod: 'counter',
      lines: [{ itemId: other.carne.id, quantity: 9 }],
    })
    busy.assertStatus(200)

    // No pace of its own: the fixed estimate, not the other kitchen's.
    const wait = await client.get(`/api/v1/public/menu/${store.slug}/wait`)
    assert.deepEqual(wait.body().data, { minutes: 20, live: false })

    // With its own pace: an empty queue, and the other store's pastry in the bag is not one.
    await KitchenEvent.createMany(
      Array.from({ length: 12 }, (_, index) => ({
        storeId: store.id,
        units: 1,
        createdAt: start.plus({ minutes: index * 2 }),
      }))
    )
    const own = await client.get(`/api/v1/public/menu/${store.slug}/wait?lines=${carne.id}:1`)
    assert.deepEqual(own.body().data, { minutes: 7, live: true })
    const foreign = await client.get(
      `/api/v1/public/menu/${store.slug}/wait?lines=${carne.id}:1,${other.carne.id}:5`
    )
    assert.deepEqual(foreign.body().data, { minutes: 7, live: true })
  })

  test("the kitchen's taps are its pace, and they keep an order from looking stalled", async ({
    client,
    assert,
  }) => {
    const { store, carne } = await createMenuStore()
    const cook = await createUser()
    await linkUser(store, cook, StoreRole.KITCHEN)
    const placed = await client
      .post(`/api/v1/public/menu/${store.slug}/orders`)
      .json({ customer, paymentMethod: 'counter', lines: [{ itemId: carne.id, quantity: 3 }] })
    const order = await Order.findByOrFail('publicToken', placed.body().data.publicToken)
    assert.isNotNull(order.movedAt)
    // Long ago, as far as the board can tell.
    await Order.query()
      .where('id', order.id)
      .update({ movedAt: DateTime.now().minus({ hours: 1 }) })
    const line = await OrderItem.query().where('orderId', order.id).firstOrFail()

    const prepare = async (quantity: number) => {
      const response = await client
        .post(`/api/v1/stores/${store.id}/kitchen/prepare`)
        .json({ units: [{ lineId: line.id, quantity }] })
        .loginAs(cook)
      response.assertStatus(200)
    }
    await prepare(2)
    await order.refresh()
    assert.isAbove(order.movedAt!.toMillis(), DateTime.now().minus({ minutes: 1 }).toMillis())

    // An undo is neither pace nor progress: still stalled.
    const longAgo = DateTime.now().minus({ hours: 1 })
    await Order.query().where('id', order.id).update({ movedAt: longAgo })
    await prepare(-1)
    const events = await KitchenEvent.query().where('storeId', store.id)
    assert.deepEqual(
      events.map((event) => event.units),
      [2]
    )
    await order.refresh()
    assert.isBelow(order.movedAt!.toMillis(), DateTime.now().minus({ minutes: 30 }).toMillis())
    // The board reads it.
    const board = await client.get(`/api/v1/stores/${store.id}/orders`).loginAs(cook)
    assert.equal(board.body().data[0].movedAt, order.movedAt!.toISO())
  })

  test('managers set the frying minutes and the stalled alert; others cannot', async ({
    client,
    assert,
  }) => {
    const { store } = await createMenuStore()
    const manager = await createUser()
    const attendant = await createUser()
    await linkUser(store, manager, StoreRole.MANAGER)
    await linkUser(store, attendant, StoreRole.ATTENDANT)
    const update = async (json: object, status: number, user = manager) => {
      const response = await client.put(`/api/v1/stores/${store.id}`).json(json).loginAs(user)
      response.assertStatus(status)
      return response.body().data
    }

    assert.include(await update({ fryMinutes: 7, stalledAfterMinutes: 12 }, 200), {
      fryMinutes: 7,
      stalledAfterMinutes: 12,
    })
    // Off.
    await update({ stalledAfterMinutes: null }, 200)
    await store.refresh()
    assert.isNull(store.stalledAfterMinutes)
    await update({ fryMinutes: 61 }, 422)
    await update({ stalledAfterMinutes: 1 }, 422)
    await update({ fryMinutes: 3 }, 403, attendant)
  })
})
