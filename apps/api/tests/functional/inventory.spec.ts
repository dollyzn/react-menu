import { test } from '@japa/runner'
import StoreRole from '#enums/store_role'
import Ingredient from '#models/ingredient'
import Order from '#models/order'
import { createMenuStore, createUser, linkUser } from '#tests/helpers/fixtures'
import { emptyDatabase } from '#tests/helpers/database'

const customer = { name: 'Ana', phone: '11987654321' }

async function stockedStore() {
  const manager = await createUser()
  const menu = await createMenuStore()
  await linkUser(menu.store, manager, StoreRole.MANAGER)
  menu.store.inventoryEnabled = true
  await menu.store.save()

  const massa = await Ingredient.create({
    storeId: menu.store.id,
    name: 'Massa',
    unit: 'un',
    stockQuantity: 3,
    minStock: 1,
  })
  const carneMoida = await Ingredient.create({
    storeId: menu.store.id,
    name: 'Carne moída',
    unit: 'g',
    stockQuantity: 500,
    minStock: 100,
  })
  const catupiry = await Ingredient.create({
    storeId: menu.store.id,
    name: 'Catupiry',
    unit: 'g',
    stockQuantity: 100,
    minStock: 0,
  })
  await menu.carne.related('ingredients').attach({
    [massa.id]: { quantity: 1 },
    [carneMoida.id]: { quantity: 80 },
  })
  await menu.catupiry.related('ingredients').attach({ [catupiry.id]: { quantity: 30 } })

  return { ...menu, manager, massa, carneMoida, catupiryStock: catupiry }
}

test.group('Inventory', (group) => {
  group.each.setup(() => emptyDatabase)

  test('orders consume item and add-on recipes when they enter the kitchen', async ({
    client,
    assert,
  }) => {
    const { store, carne, catupiry, massa, carneMoida, catupiryStock } = await stockedStore()

    const response = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer,
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 2, addonIds: [catupiry.id] }],
    })

    response.assertStatus(200)
    await Promise.all([massa.refresh(), carneMoida.refresh(), catupiryStock.refresh()])
    assert.equal(massa.stockQuantity, 1)
    assert.equal(carneMoida.stockQuantity, 340)
    assert.equal(catupiryStock.stockQuantity, 40)
  })

  test('items without enough stock become unavailable', async ({ client, assert }) => {
    const { store, carne, massa } = await stockedStore()
    massa.stockQuantity = 0
    await massa.save()

    const menu = await client.get(`/api/v1/public/menu/${store.slug}`)
    const order = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer,
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 1 }],
    })

    const carneEntry = menu
      .body()
      .data.categories[0].items.find((item: { id: string }) => item.id === carne.id)
    assert.isFalse(carneEntry.isAvailable)
    order.assertStatus(422)
  })

  test('an order needing more than the stock is refused, whole cart counted', async ({
    client,
    assert,
  }) => {
    const { store, carne, catupiry, massa, manager, catupiryStock } = await stockedStore()
    const order = (lines: object[]) =>
      client
        .post(`/api/v1/public/menu/${store.slug}/orders`)
        .json({ customer, paymentMethod: 'counter', lines })

    // 3 dough sheets: 10 meat pastries can't be made.
    const tooMany = await order([{ itemId: carne.id, quantity: 10 }])
    tooMany.assertStatus(422)
    tooMany.assertBodyContains({
      code: 'E_OUT_OF_STOCK',
      error: 'Só dá para fazer 3 Pastel de Carne agora (acabando massa).',
      details: { ingredient: 'Massa', itemIds: [carne.id] },
    })
    // Split in lines it is the same total.
    const split = await order([
      { itemId: carne.id, quantity: 2 },
      { itemId: carne.id, quantity: 2, notes: 'bem passado' },
    ])
    split.assertStatus(422)
    // Add-ons count per unit of their line: 2 × 30 g of catupiry > 50 g.
    catupiryStock.stockQuantity = 50
    await catupiryStock.save()
    const addon = await order([{ itemId: carne.id, quantity: 2, addonIds: [catupiry.id] }])
    addon.assertStatus(422)
    addon.assertBodyContains({ code: 'E_OUT_OF_STOCK' })
    // The counter (POS) is held to the same stock.
    const pos = await client
      .post(`/api/v1/stores/${store.id}/orders`)
      .json({ customer: { name: 'Balcão' }, lines: [{ itemId: carne.id, quantity: 4 }] })
      .loginAs(manager)
    pos.assertStatus(422)

    await massa.refresh()
    assert.equal(massa.stockQuantity, 3, 'refused orders consume nothing')
    const exact = await order([{ itemId: carne.id, quantity: 3 }])
    exact.assertStatus(200)
  })

  test('the menu says how many units are left', async ({ client, assert }) => {
    const { store, carne, queijo, catupiry } = await stockedStore()

    const menu = await client.get(`/api/v1/public/menu/${store.slug}`)

    const items = menu
      .body()
      .data.categories.flatMap((category: { items: object[] }) => category.items)
    const find = (id: string) => items.find((item: { id: string }) => item.id === id)
    // Dough (3 ÷ 1) is scarcer than meat (500 ÷ 80); catupiry 100 ÷ 30.
    assert.equal(find(carne.id).stockLeft, 3)
    assert.equal(
      find(carne.id).addons.find((a: { id: string }) => a.id === catupiry.id).stockLeft,
      3
    )
    assert.isNull(find(queijo.id).stockLeft, 'no recipe, no limit')
  })

  test('cancelling an order puts its ingredients back', async ({ client, assert }) => {
    const { store, carne, manager, massa } = await stockedStore()
    const placed = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer,
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 1 }],
    })
    const order = await Order.findByOrFail('publicToken', placed.body().data.publicToken)

    const cancel = await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/cancel`)
      .loginAs(manager)

    cancel.assertStatus(200)
    await massa.refresh()
    assert.equal(massa.stockQuantity, 3)
  })

  test('a physical count records the difference as an adjustment', async ({ client, assert }) => {
    const { store, manager, carneMoida } = await stockedStore()

    const response = await client
      .post(`/api/v1/stores/${store.id}/ingredients/${carneMoida.id}/movements`)
      .json({ type: 'adjustment', quantity: 420, note: 'Contagem de sexta' })
      .loginAs(manager)
    const movements = await client
      .get(`/api/v1/stores/${store.id}/ingredients/${carneMoida.id}/movements`)
      .loginAs(manager)

    response.assertStatus(200)
    await carneMoida.refresh()
    assert.equal(carneMoida.stockQuantity, 420)
    assert.equal(movements.body().data[0].quantity, -80)
  })

  test('stores without inventory tracking never block sales', async ({ client }) => {
    const { store, carne, massa } = await stockedStore()
    store.inventoryEnabled = false
    await store.save()
    massa.stockQuantity = 0
    await massa.save()

    const response = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer,
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 1 }],
    })

    response.assertStatus(200)
  })

  test('ingredients list is paginated, sorted and filtered by stock status', async ({
    client,
    assert,
  }) => {
    const { store, manager } = await stockedStore()
    await Ingredient.create({
      storeId: store.id,
      name: 'Queijo',
      unit: 'g',
      stockQuantity: 50,
      minStock: 100,
    })
    const url = `/api/v1/stores/${store.id}/ingredients`

    const page = await client
      .get(url)
      .qs({ page: 1, perPage: 2, sort: 'stockQuantity:desc' })
      .loginAs(manager)
    page.assertStatus(200)
    assert.deepEqual(
      page.body().data.map((i: { name: string }) => i.name),
      ['Carne moída', 'Catupiry']
    )
    assert.equal(page.body().meta.total, 4)

    // Search ignores case.
    const search = await client.get(url).qs({ name: 'carne' }).loginAs(manager)
    assert.deepEqual(
      search.body().data.map((i: { name: string }) => i.name),
      ['Carne moída']
    )
    // "_" is a character: it finds no one.
    const wildcard = await client.get(url).qs({ name: '_' }).loginAs(manager)
    assert.equal(wildcard.body().meta.total, 0)

    const low = await client.get(url).qs({ stock: 'low' }).loginAs(manager)
    assert.deepEqual(
      low.body().data.map((i: { name: string }) => i.name),
      ['Queijo']
    )

    const grams = await client.get(url).qs({ unit: 'g', stock: 'ok' }).loginAs(manager)
    assert.deepEqual(
      grams.body().data.map((i: { name: string }) => i.name),
      ['Carne moída', 'Catupiry']
    )

    // Names are one per store whatever the case, on create and on rename;
    // a name with "_" is its own.
    const queijo = await Ingredient.findByOrFail({ storeId: store.id, name: 'Queijo' })
    const taken = await client.post(url).json({ name: 'QUEIJO', unit: 'g' }).loginAs(manager)
    taken.assertStatus(422)
    const renamed = await client
      .put(`${url}/${queijo.id}`)
      .json({ name: 'catupiry' })
      .loginAs(manager)
    renamed.assertStatus(422)
    const lookAlike = await client.post(url).json({ name: 'Q_eijo', unit: 'g' }).loginAs(manager)
    lookAlike.assertStatus(200)
  })

  test('ingredients list counts each unit and stock status option', async ({ client, assert }) => {
    const { store, manager } = await stockedStore()
    await Ingredient.create({
      storeId: store.id,
      name: 'Queijo',
      unit: 'g',
      stockQuantity: 50,
      minStock: 100,
    })
    const facets = async (qs: Record<string, string>) => {
      const response = await client
        .get(`/api/v1/stores/${store.id}/ingredients`)
        .qs({ facets: '1', ...qs })
        .loginAs(manager)
      response.assertStatus(200)
      return response.body().meta.facets as {
        unit: Record<string, number>
        stock: { low: number; ok: number }
      }
    }

    assert.deepEqual(await facets({}), { unit: { un: 1, g: 3 }, stock: { low: 1, ok: 3 } })
    // Each filter leaves its own choice out and follows the other.
    assert.deepEqual(await facets({ unit: 'g' }), {
      unit: { un: 1, g: 3 },
      stock: { low: 1, ok: 2 },
    })
    const lowOnly = await facets({ stock: 'low' })
    assert.deepEqual(lowOnly.unit, { g: 1 })

    // Not asked (the "acabando" badge, the recipe picker): no counts run.
    const badge = await client
      .get(`/api/v1/stores/${store.id}/ingredients`)
      .qs({ stock: 'low', perPage: 1 })
      .loginAs(manager)
    assert.notProperty(badge.body().meta, 'facets')
  })

  test("another store's member can't list the ingredients", async ({ client }) => {
    const { store } = await stockedStore()
    const outsider = await stockedStore()

    const response = await client
      .get(`/api/v1/stores/${store.id}/ingredients`)
      .loginAs(outsider.manager)

    response.assertStatus(403)
  })

  test('recipes only accept ingredients of the same store', async ({ client }) => {
    const { store, manager, carne } = await stockedStore()
    const other = await stockedStore()

    const response = await client
      .put(`/api/v1/stores/${store.id}/items/${carne.id}/recipe`)
      .json({ ingredients: [{ ingredientId: other.massa.id, quantity: 1 }] })
      .loginAs(manager)

    response.assertStatus(422)
  })

  test('a waste over the stock is refused; a count fixes it instead', async ({
    client,
    assert,
  }) => {
    const { store, manager, carneMoida } = await stockedStore()
    const url = `/api/v1/stores/${store.id}/ingredients/${carneMoida.id}/movements`

    const tooMuch = await client.post(url).json({ type: 'waste', quantity: 600 }).loginAs(manager)
    tooMuch.assertStatus(422)
    tooMuch.assertBodyContains({ code: 'E_NOT_ENOUGH_STOCK', details: { stockQuantity: 500 } })
    const nothing = await client.post(url).json({ type: 'purchase', quantity: 0 }).loginAs(manager)
    nothing.assertBodyContains({ code: 'E_INVALID_QUANTITY' })

    const all = await client.post(url).json({ type: 'waste', quantity: 500 }).loginAs(manager)
    all.assertStatus(200)
    await carneMoida.refresh()
    assert.equal(carneMoida.stockQuantity, 0)
  })

  test('the history names the order and who recorded each entry', async ({ client, assert }) => {
    const { store, manager, carne, massa } = await stockedStore()
    const placed = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer,
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 1 }],
    })
    const order = await Order.findByOrFail('publicToken', placed.body().data.publicToken)
    await client
      .post(`/api/v1/stores/${store.id}/ingredients/${massa.id}/movements`)
      .json({ type: 'purchase', quantity: 10 })
      .loginAs(manager)

    const history = await client
      .get(`/api/v1/stores/${store.id}/ingredients/${massa.id}/movements`)
      .loginAs(manager)
    history.assertStatus(200)
    const [purchase, consumption] = history.body().data
    assert.include(purchase, { type: 'purchase', quantity: 10, userName: manager.name })
    assert.include(consumption, { type: 'consumption', orderNumber: order.number })
  })

  test('names are unique in any case, with a code', async ({ client, assert }) => {
    const { store, manager, massa } = await stockedStore()
    const created = await client
      .post(`/api/v1/stores/${store.id}/ingredients`)
      .json({ name: 'MASSA', unit: 'un' })
      .loginAs(manager)
    created.assertStatus(422)
    created.assertBodyContains({ code: 'E_INGREDIENT_NAME_TAKEN' })
    const renamed = await client
      .put(`/api/v1/stores/${store.id}/ingredients/${massa.id}`)
      .json({ name: 'carne moída' })
      .loginAs(manager)
    renamed.assertBodyContains({ code: 'E_INGREDIENT_NAME_TAKEN' })

    // Two at once that differ only in case: one of them is refused.
    const both = await Promise.all(
      ['Tomate', 'tomate'].map((name) =>
        client
          .post(`/api/v1/stores/${store.id}/ingredients`)
          .json({ name, unit: 'g' })
          .loginAs(manager)
      )
    )
    assert.sameMembers(
      both.map((response) => response.status()),
      [200, 422]
    )
  })

  test('the unit changes only while nothing depends on it', async ({ client, assert }) => {
    const { store, manager, carneMoida } = await stockedStore()
    const inUse = await client
      .put(`/api/v1/stores/${store.id}/ingredients/${carneMoida.id}`)
      .json({ unit: 'kg' })
      .loginAs(manager)
    inUse.assertStatus(409)
    inUse.assertBodyContains({ code: 'E_UNIT_IN_USE' })

    const fresh = await client
      .post(`/api/v1/stores/${store.id}/ingredients`)
      .json({ name: 'Orégano', unit: 'g' })
      .loginAs(manager)
    const changed = await client
      .put(`/api/v1/stores/${store.id}/ingredients/${fresh.body().data.id}`)
      .json({ unit: 'kg' })
      .loginAs(manager)
    changed.assertStatus(200)
    assert.equal(changed.body().data.unit, 'kg')

    const list = await client.get(`/api/v1/stores/${store.id}/ingredients`).loginAs(manager)
    const counts = new Map(
      list
        .body()
        .data.map((row: { name: string; recipeCount: number }) => [row.name, row.recipeCount])
    )
    assert.equal(counts.get('Carne moída'), 1)
    assert.equal(counts.get('Orégano'), 0)
    const history = new Map(
      list
        .body()
        .data.map((row: { name: string; hasHistory: boolean }) => [row.name, row.hasHistory])
    )
    assert.isFalse(history.get('Orégano'))

    // Counted down to zero and in no recipe: its history is still in grams.
    const sal = await client
      .post(`/api/v1/stores/${store.id}/ingredients`)
      .json({ name: 'Sal', unit: 'g', stockQuantity: 5 })
      .loginAs(manager)
    await client
      .post(`/api/v1/stores/${store.id}/ingredients/${sal.body().data.id}/movements`)
      .json({ type: 'adjustment', quantity: 0 })
      .loginAs(manager)
    const counted = await client
      .put(`/api/v1/stores/${store.id}/ingredients/${sal.body().data.id}`)
      .json({ unit: 'kg' })
      .loginAs(manager)
    counted.assertStatus(409)
    counted.assertBodyContains({ code: 'E_UNIT_IN_USE' })
  })

  test("add-on recipes: each ingredient once, only the store's", async ({ client, assert }) => {
    const { store, manager, catupiry, catupiryStock, massa } = await stockedStore()
    const other = await stockedStore()
    const url = `/api/v1/stores/${store.id}/addons/${catupiry.id}/recipe`

    const twice = await client
      .put(url)
      .json({
        ingredients: [
          { ingredientId: catupiryStock.id, quantity: 30 },
          { ingredientId: catupiryStock.id, quantity: 10 },
        ],
      })
      .loginAs(manager)
    twice.assertBodyContains({ code: 'E_DUPLICATE_INGREDIENT' })
    const theirs = await client
      .put(url)
      .json({ ingredients: [{ ingredientId: other.massa.id, quantity: 1 }] })
      .loginAs(manager)
    theirs.assertBodyContains({ code: 'E_INVALID_INGREDIENT' })
    // Below what three decimals keep: it would be saved as nothing.
    const tiny = await client
      .put(url)
      .json({ ingredients: [{ ingredientId: massa.id, quantity: 0.0004 }] })
      .loginAs(manager)
    tiny.assertStatus(422)

    const saved = await client
      .put(url)
      .json({
        ingredients: [
          { ingredientId: catupiryStock.id, quantity: 25 },
          { ingredientId: massa.id, quantity: 1 },
        ],
      })
      .loginAs(manager)
    saved.assertStatus(200)
    const recipe = await client.get(url).loginAs(manager)
    assert.sameMembers(
      recipe
        .body()
        .data.map((row: { name: string; quantity: number }) => `${row.name}:${row.quantity}`),
      ['Catupiry:25', 'Massa:1']
    )
    // Another store's add-on is not found from here.
    const foreign = await client
      .get(`/api/v1/stores/${store.id}/addons/${other.catupiry.id}/recipe`)
      .loginAs(manager)
    foreign.assertStatus(404)
  })
})
