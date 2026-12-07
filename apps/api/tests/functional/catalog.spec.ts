import { test } from '@japa/runner'
import transmit from '@adonisjs/transmit/services/main'
import StoreRole from '#enums/store_role'
import Addon from '#models/addon'
import Category from '#models/category'
import Item from '#models/item'
import OptionGroup from '#models/option_group'
import { createMenuStore, createUser, linkUser } from '#tests/helpers/fixtures'
import { emptyDatabase } from '#tests/helpers/database'

/** A manager's store and another store with the same small menu. */
async function twoStores() {
  const manager = await createUser()
  const mine = await createMenuStore()
  await linkUser(mine.store, manager, StoreRole.MANAGER)
  const other = await createMenuStore()
  const otherCategory = await Category.findByOrFail({ storeId: other.store.id, name: 'Pastéis' })
  return { manager, mine, other, otherCategory, base: `/api/v1/stores/${mine.store.id}` }
}

test.group('Catalog', (group) => {
  group.each.setup(() => emptyDatabase)

  test('categories: create, list, update and delete, each telling open menus', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { manager, mine, base } = await twoStores()
    const broadcasts: unknown[] = []
    cleanup(transmit.on('broadcast', ({ payload }) => broadcasts.push(payload)))

    const created = await client.post(`${base}/categories`).json({ name: 'Doces' }).loginAs(manager)
    created.assertStatus(200)
    const id = created.body().data.id
    assert.equal(created.body().data.order, 3)
    assert.isTrue(created.body().data.requiresPreparation)

    const list = await client.get(`${base}/categories`).loginAs(manager)
    assert.deepEqual(
      list.body().data.map((category: { name: string }) => category.name),
      ['Pastéis', 'Bebidas', 'Doces']
    )

    const renamed = await client
      .put(`${base}/categories/${id}`)
      .json({ name: 'Sobremesas' })
      .loginAs(manager)
    renamed.assertStatus(200)
    assert.equal(renamed.body().data.name, 'Sobremesas')

    const removed = await client.delete(`${base}/categories/${id}`).loginAs(manager)
    removed.assertStatus(200)
    assert.isNull(await Category.find(id))
    assert.lengthOf(broadcasts, 3)
    assert.deepEqual(broadcasts[0], { type: 'menu.changed', storeId: mine.store.id })
  })

  test("another store's category is not found, and never moved, listed or deleted", async ({
    client,
    assert,
  }) => {
    const { manager, mine, otherCategory, base } = await twoStores()

    for (const request of [
      client.get(`${base}/categories/${otherCategory.id}`),
      client.put(`${base}/categories/${otherCategory.id}`).json({ name: 'X' }),
      client.delete(`${base}/categories/${otherCategory.id}`),
      client.get(`${base}/categories/${otherCategory.id}/items`),
      client.post(`${base}/categories/${otherCategory.id}/items`).json({ name: 'X', price: 1 }),
    ]) {
      const response = await request.loginAs(manager)
      response.assertStatus(404)
    }

    const moved = await client
      .put(`${base}/items/${mine.carne.id}`)
      .json({ categoryId: otherCategory.id })
      .loginAs(manager)
    moved.assertStatus(404)
    await mine.carne.refresh()
    assert.notEqual(mine.carne.categoryId, otherCategory.id)

    const reorder = await client
      .put(`${base}/categories/order`)
      .json({ ids: [otherCategory.id] })
      .loginAs(manager)
    reorder.assertStatus(422)
    assert.equal(reorder.body().code, 'E_STALE_ORDER')

    const bulk = await client
      .post(`${base}/categories/bulk-delete`)
      .json({ ids: [otherCategory.id] })
      .loginAs(manager)
    bulk.assertStatus(200)
    assert.isEmpty(bulk.body().data.deleted)
    assert.isNotNull(await Category.find(otherCategory.id))
    assert.isNull(await Item.findBy({ name: 'X' }))
  })

  test('items take only add-ons and choice groups of their store', async ({ client, assert }) => {
    const { manager, mine, other, base } = await twoStores()
    const pastries = await Category.findByOrFail({ storeId: mine.store.id, name: 'Pastéis' })
    const otherGroup = await OptionGroup.create({
      storeId: other.store.id,
      name: 'Escolha o queijo',
      minChoices: 1,
      maxChoices: 1,
    })

    const foreignAddon = await client
      .post(`${base}/categories/${pastries.id}/items`)
      .json({ name: 'Pastel novo', price: 12, addonIds: [mine.catupiry.id, other.catupiry.id] })
      .loginAs(manager)
    foreignAddon.assertStatus(422)
    assert.equal(foreignAddon.body().code, 'E_INVALID_ADDON')

    const foreignGroup = await client
      .put(`${base}/items/${mine.carne.id}`)
      .json({ optionGroupIds: [otherGroup.id] })
      .loginAs(manager)
    foreignGroup.assertStatus(422)
    assert.equal(foreignGroup.body().code, 'E_INVALID_GROUP')

    assert.isNull(await Item.findBy({ name: 'Pastel novo' }))
    const created = await client
      .post(`${base}/categories/${pastries.id}/items`)
      .json({ name: 'Pastel novo', price: 12, addonIds: [mine.catupiry.id] })
      .loginAs(manager)
    created.assertStatus(200)
    assert.deepEqual(
      created.body().data.addons.map((addon: { id: string }) => addon.id),
      [mine.catupiry.id]
    )
  })

  test("the items list carries each item's choice groups (the edit dialog opens with them)", async ({
    client,
    assert,
  }) => {
    const { manager, mine, base } = await twoStores()
    const cheese = await OptionGroup.create({
      storeId: mine.store.id,
      name: 'Escolha o queijo',
      minChoices: 1,
      maxChoices: 1,
    })
    await mine.carne.related('optionGroups').attach({ [cheese.id]: { order: 0 } })

    const list = await client.get(`${base}/items`).qs({ name: 'carne' }).loginAs(manager)
    list.assertStatus(200)
    assert.deepEqual(
      list.body().data[0].optionGroups.map((g: { id: string }) => g.id),
      [cheese.id]
    )
  })

  test("another store's items are not reordered, edited in bulk or deleted", async ({
    client,
    assert,
  }) => {
    const { manager, mine, other, base } = await twoStores()
    const pastries = await Category.findByOrFail({ storeId: mine.store.id, name: 'Pastéis' })

    const reorder = await client
      .put(`${base}/categories/${pastries.id}/items/order`)
      .json({ ids: [mine.queijo.id, other.carne.id] })
      .loginAs(manager)
    reorder.assertStatus(422)
    assert.equal(reorder.body().code, 'E_STALE_ORDER')

    const bulkUpdate = await client
      .post(`${base}/items/bulk-update`)
      .json({
        changes: [{ id: other.carne.id, updatedAt: other.carne.updatedAt.toISO(), price: 1 }],
      })
      .loginAs(manager)
    bulkUpdate.assertStatus(409)
    assert.deepEqual(bulkUpdate.body().details.ids, [other.carne.id])

    const bulkDelete = await client
      .post(`${base}/items/bulk-delete`)
      .json({ ids: [other.carne.id, mine.coca.id] })
      .loginAs(manager)
    bulkDelete.assertStatus(200)
    assert.deepEqual(
      bulkDelete.body().data.deleted.map((item: { id: string }) => item.id),
      [mine.coca.id]
    )
    assert.isNotNull(await Item.find(other.carne.id))
    await other.carne.refresh()
    assert.equal(other.carne.price, 15)
  })

  test("add-ons: create, update and delete; another store's are not found", async ({
    client,
    assert,
  }) => {
    const { manager, mine, other, base } = await twoStores()

    const created = await client
      .post(`${base}/addons`)
      .json({ name: 'Cheddar', price: 4 })
      .loginAs(manager)
    created.assertStatus(200)
    const id = created.body().data.id

    const updated = await client.put(`${base}/addons/${id}`).json({ price: 5 }).loginAs(manager)
    updated.assertStatus(200)
    assert.equal(updated.body().data.price, 5)

    const list = await client.get(`${base}/addons`).loginAs(manager)
    assert.sameMembers(
      list.body().data.map((addon: { name: string }) => addon.name),
      ['Catupiry', 'Cheddar']
    )

    const byItem = await client.get(`${base}/items/${mine.carne.id}/addons`).loginAs(manager)
    byItem.assertStatus(200)
    assert.deepEqual(
      byItem.body().data.map((addon: { id: string }) => addon.id),
      [mine.catupiry.id]
    )

    for (const request of [
      client.get(`${base}/addons/${other.catupiry.id}`),
      client.put(`${base}/addons/${other.catupiry.id}`).json({ price: 1 }),
      client.delete(`${base}/addons/${other.catupiry.id}`),
      client.get(`${base}/items/${other.carne.id}/addons`),
    ]) {
      const response = await request.loginAs(manager)
      response.assertStatus(404)
    }

    const bulk = await client
      .post(`${base}/addons/bulk-delete`)
      .json({ ids: [other.catupiry.id, id] })
      .loginAs(manager)
    bulk.assertStatus(200)
    assert.deepEqual(
      bulk.body().data.deleted.map((addon: { id: string }) => addon.id),
      [id]
    )
    assert.isNotNull(await Addon.find(other.catupiry.id))
  })

  test('creating, reordering and deleting items tell open menus', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { manager, mine, base } = await twoStores()
    const pastries = await Category.findByOrFail({ storeId: mine.store.id, name: 'Pastéis' })
    const broadcasts: unknown[] = []
    cleanup(transmit.on('broadcast', ({ payload }) => broadcasts.push(payload)))

    const created = await client
      .post(`${base}/categories/${pastries.id}/items`)
      .json({ name: 'Pastel de Palmito', price: 16 })
      .loginAs(manager)
    created.assertStatus(200)
    const reorder = await client
      .put(`${base}/categories/${pastries.id}/items/order`)
      .json({ ids: [created.body().data.id, mine.queijo.id, mine.carne.id] })
      .loginAs(manager)
    reorder.assertStatus(200)
    const removed = await client.delete(`${base}/items/${mine.queijo.id}`).loginAs(manager)
    removed.assertStatus(200)

    const changed = { type: 'menu.changed', storeId: mine.store.id }
    assert.deepEqual(broadcasts, [changed, changed, changed])
  })

  test('attendants read the catalog but never change it', async ({ client }) => {
    const { mine, base } = await twoStores()
    const attendant = await createUser()
    await linkUser(mine.store, attendant, StoreRole.ATTENDANT)

    const list = await client.get(`${base}/categories`).loginAs(attendant)
    list.assertStatus(200)
    const create = await client
      .post(`${base}/addons`)
      .json({ name: 'Cheddar', price: 4 })
      .loginAs(attendant)
    create.assertStatus(403)
  })
})
