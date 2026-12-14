import { test } from '@japa/runner'
import transmit from '@adonisjs/transmit/services/main'
import { DateTime } from 'luxon'
import StoreRole from '#enums/store_role'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import Coupon from '#models/coupon'
import Order from '#models/order'
import OrderItem from '#models/order_item'
import Promotion from '#models/promotion'
import { createMenuStore, createUser, linkUser } from '#tests/helpers/fixtures'
import redis from '@adonisjs/redis/services/main'
import AnnouncePromotionWindows from '#jobs/announce_promotion_windows'
import { runJob } from '#tests/helpers/queue'
import { emptyDatabase } from '#tests/helpers/database'

const customer = { name: 'Ana Souza', phone: '(11) 98765-4321' }
const today = () => DateTime.now().setZone(BUSINESS_TIMEZONE).toISODate()!

/** A store with a manager and an attendant, and another store (for cross-store checks). */
async function setup() {
  const menu = await createMenuStore()
  const manager = await createUser({ name: 'Gina Gerente' })
  const attendant = await createUser({ name: 'Caio Caixa' })
  await linkUser(menu.store, manager, StoreRole.MANAGER)
  await linkUser(menu.store, attendant, StoreRole.ATTENDANT)
  const other = await createMenuStore()
  const pastries = await menu.carne.related('category').query().firstOrFail()
  return { ...menu, pastries, manager, attendant, other, base: `/api/v1/stores/${menu.store.id}` }
}

const promotionBody = (extra: Record<string, unknown> = {}) => ({
  name: 'Terça do pastel',
  discountType: 'percent',
  value: 20,
  weekdays: null,
  startTime: null,
  endTime: null,
  startsOn: null,
  endsOn: null,
  itemIds: [],
  categoryIds: [],
  ...extra,
})

const couponBody = (extra: Record<string, unknown> = {}) => ({
  code: 'bemvindo',
  description: 'Boas-vindas',
  discountType: 'percent',
  value: 10,
  maxDiscount: null,
  minSubtotal: null,
  startsOn: null,
  endsOn: null,
  usageLimit: null,
  perCustomerLimit: null,
  firstOrderOnly: false,
  ...extra,
})

test.group('Promotions', (group) => {
  group.each.setup(() => emptyDatabase)

  test('managers create one; the menu shows the new price and open menus are told', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { store, pastries, carne, coca, manager, base } = await setup()
    const broadcasts: unknown[] = []
    cleanup(transmit.on('broadcast', ({ payload }) => broadcasts.push(payload)))

    const created = await client
      .post(`${base}/promotions`)
      .json(promotionBody({ categoryIds: [pastries.id] }))
      .loginAs(manager)
    created.assertStatus(200)
    created.assertBodyContains({
      data: { name: 'Terça do pastel', status: 'active', running: true, label: '-20%' },
    })
    assert.deepEqual(broadcasts, [{ type: 'menu.changed', storeId: store.id }])

    const menu = await client.get(`/api/v1/public/menu/${store.slug}`)
    const items = menu
      .body()
      .data.categories.flatMap((category: { items: unknown[] }) => category.items)
    const pastel = items.find((item: { id: string }) => item.id === carne.id)
    assert.equal(pastel.price, 12)
    assert.equal(pastel.listPrice, 15)
    assert.equal(pastel.promotion.name, 'Terça do pastel')
    const drink = items.find((item: { id: string }) => item.id === coca.id)
    assert.equal(drink.price, 6)
    assert.isNull(drink.promotion)

    const list = await client.get(`${base}/promotions?facets=1`).loginAs(manager)
    assert.lengthOf(list.body().data, 1)
    assert.deepEqual(list.body().meta.facets.status, { active: 1 })
  })

  test('orders, online and at the POS, keep the price and the promotion on the line', async ({
    client,
    assert,
  }) => {
    const { store, carne, catupiry, attendant, base } = await setup()
    const promotion = await Promotion.create({
      storeId: store.id,
      name: 'Pastel de carne -R$ 3',
      discountType: 'amount',
      value: 3,
    })
    await promotion.related('items').attach([carne.id])

    const online = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer,
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 2, addonIds: [catupiry.id] }],
    })
    online.assertStatus(200)
    // (15 − 3 + 3) × 2: the add-on keeps its price.
    assert.equal(online.body().data.total, 30)
    assert.equal(online.body().data.items[0].listUnitPrice, 15)
    assert.equal(online.body().data.items[0].promotionName, 'Pastel de carne -R$ 3')

    const pos = await client
      .post(`${base}/orders`)
      .json({
        customer: { name: 'Balcão' },
        lines: [{ itemId: carne.id, quantity: 1 }],
        counterMethod: 'cash',
        amount: 12,
      })
      .loginAs(attendant)
    pos.assertStatus(200)
    assert.equal(pos.body().data.total, 12)
    const line = await OrderItem.findByOrFail('orderId', pos.body().data.id)
    assert.equal(line.unitPrice, 12)
    assert.equal(line.promotionId, promotion.id)
  })

  test("outside its hours or paused, prices are the menu's", async ({ client, assert }) => {
    const { store, pastries, carne, manager, base } = await setup()
    const now = DateTime.now().setZone(BUSINESS_TIMEZONE)
    // A window that ended an hour ago (or tomorrow's, around midnight).
    const later = now.hour >= 22 || now.hour < 2
    const created = await client
      .post(`${base}/promotions`)
      .json(
        promotionBody({
          categoryIds: [pastries.id],
          ...(later
            ? { startsOn: now.plus({ days: 2 }).toISODate() }
            : {
                startTime: now.minus({ hours: 2 }).toFormat('HH:00'),
                endTime: now.minus({ hours: 1 }).toFormat('HH:00'),
              }),
        })
      )
      .loginAs(manager)
    created.assertStatus(200)
    assert.isFalse(created.body().data.running)

    const quote = await client
      .post(`/api/v1/public/menu/${store.slug}/quote`)
      .json({ lines: [{ itemId: carne.id, quantity: 1 }] })
    assert.equal(quote.body().data.total, 15)

    const always = await client
      .post(`${base}/promotions`)
      .json(promotionBody({ categoryIds: [pastries.id] }))
      .loginAs(manager)
    await client
      .put(`${base}/promotions/${always.body().data.id}/paused`)
      .json({ paused: true })
      .loginAs(manager)
      .then((response) =>
        response.assertBodyContains({ data: { status: 'paused', running: false } })
      )
    const paused = await client
      .post(`/api/v1/public/menu/${store.slug}/quote`)
      .json({ lines: [{ itemId: carne.id, quantity: 1 }] })
    assert.equal(paused.body().data.total, 15)
  })

  test("a partner sells at the menu's prices", async ({ assert }) => {
    // The partner's menu leaves promotions out (PublicMenuService.menuOf).
    const { store, pastries } = await setup()
    const promotion = await Promotion.create({
      storeId: store.id,
      name: 'Tudo -50%',
      discountType: 'percent',
      value: 50,
    })
    await promotion.related('categories').attach([pastries.id])
    const { default: PublicMenuService } = await import('#services/public_menu_service')
    const { default: app } = await import('@adonisjs/core/services/app')
    const menus = await app.container.make(PublicMenuService)
    const menu = await menus.menuOf(store.id, () => true)
    assert.isTrue(
      menu.categories.flatMap((category) => category.items).every((item) => item.promotion === null)
    )
  })

  test('the rule, the targets and the access are checked', async ({ client, assert }) => {
    const { manager, attendant, other, base } = await setup()

    const bad = await client
      .post(`${base}/promotions`)
      .json(promotionBody({ value: 120 }))
      .loginAs(manager)
    bad.assertStatus(422)

    // Another store's item is never linked.
    const foreign = await client
      .post(`${base}/promotions`)
      .json(promotionBody({ itemIds: [other.carne.id] }))
      .loginAs(manager)
    foreign.assertStatus(422)
    foreign.assertBodyContains({ code: 'E_INVALID_PROMOTION_TARGET' })

    // Attendants don't manage promotions.
    const refused = await client.get(`${base}/promotions`).loginAs(attendant)
    refused.assertStatus(403)

    // Another store's promotion is not found from here.
    const theirs = await Promotion.create({
      storeId: other.store.id,
      name: 'Deles',
      discountType: 'percent',
      value: 10,
    })
    for (const request of [
      client.get(`${base}/promotions/${theirs.id}`),
      client.put(`${base}/promotions/${theirs.id}`).json(promotionBody({ itemIds: [] })),
      client.put(`${base}/promotions/${theirs.id}/paused`).json({ paused: true }),
      client.delete(`${base}/promotions/${theirs.id}`),
    ]) {
      const response = await request.loginAs(manager)
      assert.oneOf(response.status(), [404, 422])
    }
    await theirs.refresh()
    assert.isNull(theirs.pausedAt)

    // Someone from outside the store gets nothing.
    const stranger = await createUser()
    const outside = await client.get(`${base}/promotions`).loginAs(stranger)
    assert.oneOf(outside.status(), [403, 404])
  })
})

test.group('Coupons', (group) => {
  group.each.setup(() => emptyDatabase)

  test('created in capitals, quoted and used at checkout', async ({ client, assert }) => {
    const { store, carne, coca, manager, base } = await setup()
    const created = await client
      .post(`${base}/coupons`)
      .json(couponBody({ maxDiscount: 4 }))
      .loginAs(manager)
    created.assertStatus(200)
    created.assertBodyContains({ data: { code: 'BEMVINDO', status: 'active', uses: 0 } })

    const lines = [
      { itemId: carne.id, quantity: 2 },
      { itemId: coca.id, quantity: 1 },
    ]
    const quote = await client
      .post(`/api/v1/public/menu/${store.slug}/quote`)
      .json({ lines, couponCode: ' bemVindo ' })
    quote.assertStatus(200)
    // 10% of 36 is 3,60 (under the R$ 4 cap).
    quote.assertBodyContains({
      data: { subtotal: 36, couponDiscount: 3.6, total: 32.4, coupon: { code: 'BEMVINDO' } },
    })

    const placed = await client
      .post(`/api/v1/public/menu/${store.slug}/orders`)
      .json({ customer, paymentMethod: 'counter', lines, couponCode: 'BEMVINDO' })
    placed.assertStatus(200)
    placed.assertBodyContains({
      data: {
        subtotal: 36,
        couponCode: 'BEMVINDO',
        couponDiscount: 3.6,
        total: 32.4,
        amountDue: 32.4,
      },
    })

    const list = await client.get(`${base}/coupons`).loginAs(manager)
    assert.equal(list.body().data[0].uses, 1)
    assert.equal(list.body().data[0].discountTotal, 3.6)

    // Used: it can't be deleted, only paused.
    const deleted = await client
      .delete(`${base}/coupons/${created.body().data.id}`)
      .loginAs(manager)
    deleted.assertStatus(409)
  })

  test('refused with the reason: unknown, minimum, used up, per customer and first order', async ({
    client,
  }) => {
    const { store, carne, manager, base } = await setup()
    const quote = (couponCode: string, extra: Record<string, unknown> = {}) =>
      client
        .post(`/api/v1/public/menu/${store.slug}/quote`)
        .json({ lines: [{ itemId: carne.id, quantity: 1 }], couponCode, ...extra })

    const unknown = await quote('NAOEXISTE')
    unknown.assertBodyContains({ code: 'E_COUPON_INVALID' })

    await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'MINIMO', minSubtotal: 50 }))
      .loginAs(manager)
    const minimum = await quote('MINIMO')
    minimum.assertStatus(422)
    minimum.assertBodyContains({ code: 'E_COUPON_MIN_SUBTOTAL', details: { missing: 35 } })

    await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'UMAVEZ', usageLimit: 1 }))
      .loginAs(manager)
    const order = { customer, paymentMethod: 'counter', lines: [{ itemId: carne.id, quantity: 1 }] }
    await client
      .post(`/api/v1/public/menu/${store.slug}/orders`)
      .json({ ...order, couponCode: 'UMAVEZ' })
    const usedUp = await quote('UMAVEZ')
    usedUp.assertBodyContains({ code: 'E_COUPON_EXHAUSTED' })

    await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'PORCLIENTE', perCustomerLimit: 1 }))
      .loginAs(manager)
    const noPhone = await quote('PORCLIENTE')
    noPhone.assertBodyContains({ code: 'E_COUPON_PHONE' })
    await client
      .post(`/api/v1/public/menu/${store.slug}/orders`)
      .json({ ...order, couponCode: 'PORCLIENTE' })
    // The quote never tells whether a phone has ordered (anyone may type
    // one); the order does, and the same phone spelled without the ninth
    // digit is the same customer.
    const quotedForUsedPhone = await quote('PORCLIENTE', { phone: '(11) 8765-4321' })
    quotedForUsedPhone.assertStatus(200)
    const usedByPhone = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      ...order,
      customer: { ...customer, phone: '(11) 8765-4321' },
      couponCode: 'PORCLIENTE',
    })
    usedByPhone.assertStatus(422)
    usedByPhone.assertBodyContains({ code: 'E_COUPON_USED' })
    const otherPhone = await quote('PORCLIENTE', { phone: '(11) 91234-5678' })
    otherPhone.assertStatus(200)

    await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'PRIMEIRA', firstOrderOnly: true }))
      .loginAs(manager)
    const quotedNotFirst = await quote('PRIMEIRA', { phone: customer.phone })
    quotedNotFirst.assertStatus(200)
    const notFirst = await client
      .post(`/api/v1/public/menu/${store.slug}/orders`)
      .json({ ...order, couponCode: 'PRIMEIRA' })
    notFirst.assertBodyContains({ code: 'E_COUPON_FIRST_ORDER' })

    // The POS quote is staff's: it says so before sending.
    const atCounter = await client
      .post(`${base}/orders/quote`)
      .json({
        lines: [{ itemId: carne.id, quantity: 1 }],
        couponCode: 'PRIMEIRA',
        phone: customer.phone,
      })
      .loginAs(manager)
    atCounter.assertBodyContains({ code: 'E_COUPON_FIRST_ORDER' })
  })

  test('a cancelled order gives its use back', async ({ client, assert }) => {
    const { store, carne, manager, base } = await setup()
    await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'UNICO', usageLimit: 1 }))
      .loginAs(manager)
    const placed = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer,
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 1 }],
      couponCode: 'UNICO',
    })
    const order = await Order.findByOrFail('publicToken', placed.body().data.publicToken)
    await client.post(`${base}/orders/${order.id}/cancel`).loginAs(manager)

    const again = await client
      .post(`/api/v1/public/menu/${store.slug}/quote`)
      .json({ lines: [{ itemId: carne.id, quantity: 1 }], couponCode: 'UNICO' })
    again.assertStatus(200)
    assert.equal(again.body().data.couponDiscount, 1.5)
  })

  test('a paused, expired or not started coupon is refused', async ({ client, assert }) => {
    const { store, carne, manager, base } = await setup()
    const created = await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'PAUSADO' }))
      .loginAs(manager)
    await client
      .put(`${base}/coupons/${created.body().data.id}/paused`)
      .json({ paused: true })
      .loginAs(manager)
    const yesterday = DateTime.fromISO(today()).minus({ days: 1 }).toISODate()
    const tomorrow = DateTime.fromISO(today()).plus({ days: 1 }).toISODate()
    await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'VENCIDO', endsOn: yesterday }))
      .loginAs(manager)
    await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'AMANHA', startsOn: tomorrow }))
      .loginAs(manager)

    const codes: Record<string, string> = {}
    for (const code of ['PAUSADO', 'VENCIDO', 'AMANHA']) {
      const response = await client
        .post(`/api/v1/public/menu/${store.slug}/quote`)
        .json({ lines: [{ itemId: carne.id, quantity: 1 }], couponCode: code })
      codes[code] = response.body().code
    }
    assert.deepEqual(codes, {
      PAUSADO: 'E_COUPON_INVALID',
      VENCIDO: 'E_COUPON_EXPIRED',
      AMANHA: 'E_COUPON_NOT_STARTED',
    })

    const list = await client.get(`${base}/coupons?facets=1&status=ended`).loginAs(manager)
    assert.deepEqual(
      list.body().data.map((coupon: { code: string }) => coupon.code),
      ['VENCIDO']
    )
    // Each status counted with the others' filters, not its own.
    assert.deepEqual(list.body().meta.facets.status, { paused: 1, ended: 1, scheduled: 1 })
  })

  test("codes are unique per store; another store's coupon is never found or used", async ({
    client,
    assert,
  }) => {
    const { store, carne, manager, other, base } = await setup()
    await client.post(`${base}/coupons`).json(couponBody()).loginAs(manager)
    const twice = await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'BemVindo' }))
      .loginAs(manager)
    twice.assertStatus(422)
    twice.assertBodyContains({ code: 'E_COUPON_CODE_TAKEN' })

    const theirs = await Coupon.create({
      storeId: other.store.id,
      code: 'DELES',
      discountType: 'percent',
      value: 50,
      firstOrderOnly: false,
    })
    const used = await client
      .post(`/api/v1/public/menu/${store.slug}/quote`)
      .json({ lines: [{ itemId: carne.id, quantity: 1 }], couponCode: 'DELES' })
    used.assertBodyContains({ code: 'E_COUPON_INVALID' })
    for (const request of [
      client.put(`${base}/coupons/${theirs.id}`).json(couponBody({ code: 'MEU' })),
      client.put(`${base}/coupons/${theirs.id}/paused`).json({ paused: true }),
      client.delete(`${base}/coupons/${theirs.id}`),
    ]) {
      const response = await request.loginAs(manager)
      response.assertStatus(404)
    }
    await theirs.refresh()
    assert.equal(theirs.code, 'DELES')
  })
})

test.group('Discounts by hand', (group) => {
  group.each.setup(() => emptyDatabase)

  test("the POS ticket: attendants within the store's limit, managers any", async ({
    client,
    assert,
  }) => {
    const { carne, attendant, manager, base } = await setup()
    const ticket = (discount: Record<string, unknown>) => ({
      customer: { name: 'Balcão' },
      lines: [{ itemId: carne.id, quantity: 2 }],
      discount,
    })

    // 10% by default: R$ 3 of R$ 30.
    const allowed = await client
      .post(`${base}/orders/quote`)
      .json({ lines: ticket({}).lines, discount: { type: 'amount', value: 3 } })
      .loginAs(attendant)
    allowed.assertBodyContains({ data: { manualDiscount: 3, total: 27 } })

    const over = await client
      .post(`${base}/orders`)
      .json(ticket({ type: 'percent', value: 15, reason: 'Cliente fiel' }))
      .loginAs(attendant)
    over.assertStatus(403)
    over.assertBodyContains({ code: 'E_DISCOUNT_LIMIT' })

    const byManager = await client
      .post(`${base}/orders`)
      .json({
        ...ticket({ type: 'percent', value: 15, reason: 'Cliente fiel' }),
        counterMethod: 'pix',
        amount: 25.5,
      })
      .loginAs(manager)
    byManager.assertStatus(200)
    byManager.assertBodyContains({
      data: {
        subtotal: 30,
        manualDiscount: 4.5,
        manualDiscountReason: 'Cliente fiel',
        total: 25.5,
        paymentStatus: 'paid',
      },
    })
    const detail = await client.get(`${base}/orders/${byManager.body().data.id}`).loginAs(manager)
    assert.deepEqual(detail.body().data.manualDiscountBy, { id: manager.id, name: 'Gina Gerente' })
    assert.equal(detail.body().data.receipts[0].amount, 25.5)

    // What the cashier took must still be the total.
    const changed = await client
      .post(`${base}/orders`)
      .json({ ...ticket({ type: 'amount', value: 1 }), counterMethod: 'cash', amount: 30 })
      .loginAs(attendant)
    changed.assertStatus(409)
    changed.assertBodyContains({ code: 'E_AMOUNT_CHANGED' })

    // A courtesy (amount 0) that isn't free any more is refused, never sent unpaid.
    const courtesy = await client
      .post(`${base}/orders`)
      .json({ ...ticket({ type: 'amount', value: 1 }), amount: 0 })
      .loginAs(manager)
    courtesy.assertStatus(409)
    courtesy.assertBodyContains({ code: 'E_AMOUNT_CHANGED' })
  })

  test('a free order is paid as sent and goes to the kitchen', async ({ client, assert }) => {
    const { carne, manager, base } = await setup()
    const response = await client
      .post(`${base}/orders`)
      .json({
        customer: { name: 'Cortesia' },
        lines: [{ itemId: carne.id, quantity: 1 }],
        discount: { type: 'percent', value: 100, reason: 'Cortesia' },
        payOnMachine: true,
      })
      .loginAs(manager)
    response.assertStatus(200)
    response.assertBodyContains({ data: { total: 0, paymentStatus: 'paid', status: 'received' } })
    const order = await Order.findOrFail(response.body().data.id)
    await order.load('receipts')
    assert.lengthOf(order.receipts, 0)
  })

  test('"Dar desconto" on the board: before receiving, within the limit, and once', async ({
    client,
  }) => {
    const { store, carne, attendant, manager, base } = await setup()
    store.attendantDiscountLimit = 20
    await store.save()
    const sent = await client
      .post(`${base}/orders`)
      .json({ customer: { name: 'Balcão' }, lines: [{ itemId: carne.id, quantity: 2 }] })
      .loginAs(attendant)
    const id = sent.body().data.id

    const given = await client
      .put(`${base}/orders/${id}/discount`)
      .json({ discount: { type: 'percent', value: 20, reason: 'Demorou' } })
      .loginAs(attendant)
    given.assertStatus(200)
    given.assertBodyContains({ data: { manualDiscount: 6, total: 24, amountDue: 24 } })
    // Again (a retry): nothing changes.
    const again = await client
      .put(`${base}/orders/${id}/discount`)
      .json({ discount: { type: 'percent', value: 20, reason: 'Demorou' } })
      .loginAs(attendant)
    again.assertBodyContains({ data: { total: 24 } })

    const tooMuch = await client
      .put(`${base}/orders/${id}/discount`)
      .json({ discount: { type: 'percent', value: 50 } })
      .loginAs(attendant)
    tooMuch.assertStatus(403)

    const removed = await client
      .put(`${base}/orders/${id}/discount`)
      .json({ discount: null })
      .loginAs(manager)
    removed.assertBodyContains({
      data: { manualDiscount: 0, total: 30, manualDiscountReason: null },
    })

    await client.post(`${base}/orders/${id}/payment`).json({ method: 'cash' }).loginAs(attendant)
    const paid = await client
      .put(`${base}/orders/${id}/discount`)
      .json({ discount: { type: 'amount', value: 1 } })
      .loginAs(manager)
    paid.assertStatus(409)
    paid.assertBodyContains({ code: 'E_ALREADY_PAID' })
  })

  test('a discount that leaves the order at zero pays it, and repeating it is a success', async ({
    client,
  }) => {
    const { carne, manager, base } = await setup()
    const sent = await client
      .post(`${base}/orders`)
      .json({ customer: { name: 'Balcão' }, lines: [{ itemId: carne.id, quantity: 1 }] })
      .loginAs(manager)
    const id = sent.body().data.id
    const body = { discount: { type: 'percent', value: 100, reason: 'Cortesia' } }

    const given = await client.put(`${base}/orders/${id}/discount`).json(body).loginAs(manager)
    given.assertStatus(200)
    given.assertBodyContains({ data: { total: 0, paymentStatus: 'paid' } })
    // A retry after a lost answer finds it paid: the same discount is still a success.
    const again = await client.put(`${base}/orders/${id}/discount`).json(body).loginAs(manager)
    again.assertStatus(200)
    again.assertBodyContains({ data: { total: 0 } })
  })

  test("online orders paid online and other stores' orders take none", async ({ client }) => {
    const { store, carne, manager, other, base } = await setup()
    // Pix needs the store's Mercado Pago account (never called here).
    store.merge({ mercadoPagoAccessToken: 'TEST-token', mercadoPagoWebhookSecret: 'secret' })
    await store.save()
    const placed = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer,
      paymentMethod: 'pix',
      lines: [{ itemId: carne.id, quantity: 1 }],
    })
    const order = await Order.findByOrFail('publicToken', placed.body().data.publicToken)
    const online = await client
      .put(`${base}/orders/${order.id}/discount`)
      .json({ discount: { type: 'amount', value: 1 } })
      .loginAs(manager)
    online.assertStatus(409)
    online.assertBodyContains({ code: 'E_NOT_DISCOUNTABLE' })

    const theirs = await client.post(`/api/v1/public/menu/${other.store.slug}/orders`).json({
      customer,
      paymentMethod: 'counter',
      lines: [{ itemId: other.carne.id, quantity: 1 }],
    })
    const theirOrder = await Order.findByOrFail('publicToken', theirs.body().data.publicToken)
    const foreign = await client
      .put(`${base}/orders/${theirOrder.id}/discount`)
      .json({ discount: { type: 'amount', value: 1 } })
      .loginAs(manager)
    foreign.assertStatus(404)
  })

  test("the store sets the attendants' limit; reports count what was given away", async ({
    client,
    assert,
  }) => {
    const { store, carne, pastries, attendant, manager, base } = await setup()
    const saved = await client.put(base).json({ attendantDiscountLimit: 0 }).loginAs(manager)
    saved.assertStatus(200)
    assert.equal(saved.body().data.attendantDiscountLimit, 0)
    const refused = await client
      .post(`${base}/orders/quote`)
      .json({ lines: [{ itemId: carne.id, quantity: 1 }], discount: { type: 'amount', value: 1 } })
      .loginAs(attendant)
    refused.assertStatus(403)

    const promotion = await Promotion.create({
      storeId: store.id,
      name: 'Pastel -R$ 1',
      discountType: 'amount',
      value: 1,
    })
    await promotion.related('categories').attach([pastries.id])
    await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'DEZ', discountType: 'amount', value: 2 }))
      .loginAs(manager)
    await client
      .post(`${base}/orders`)
      .json({
        customer: { name: 'Balcão' },
        lines: [{ itemId: carne.id, quantity: 2 }],
        couponCode: 'dez',
        discount: { type: 'amount', value: 1.5 },
        counterMethod: 'cash',
      })
      .loginAs(manager)

    const report = await client
      .get(`${base}/reports/sales?from=${today()}&to=${today()}`)
      .loginAs(manager)
    report.assertStatus(200)
    assert.deepEqual(report.body().data.discounts, {
      total: 5.5,
      orders: 1,
      coupon: 2,
      manual: 1.5,
      promotions: 2,
      surcharges: { total: 0, orders: 0 },
      byCoupon: [{ code: 'DEZ', orders: 1, discount: 2 }],
      byPromotion: [{ name: 'Pastel -R$ 1', units: 2, discount: 2 }],
    })
    // (15 − 1) × 2 − 2 − 1,50
    assert.equal(report.body().data.summary.revenue, 24.5)
  })
})

test.group('Surcharges and line discounts', (group) => {
  group.each.setup(() => emptyDatabase)

  test('the POS ticket: a discount per line, one on the order and a surcharge', async ({
    client,
    assert,
  }) => {
    const { carne, coca, attendant, manager, base } = await setup()
    const lines = [
      { itemId: carne.id, quantity: 2, discount: { type: 'amount', value: 2, reason: 'Amassado' } },
      { itemId: coca.id, quantity: 1 },
    ]
    // 30 + 6 = 36 before discounts; R$ 2 off the pastries' line, R$ 1 off
    // the order (R$ 3 by hand of R$ 3,60 allowed), then 10% of 34 added.
    const ticket = {
      lines,
      discount: { type: 'amount', value: 1 },
      surcharge: { type: 'percent', value: 10, reason: 'Embalagem' },
    }
    const quote = await client.post(`${base}/orders/quote`).json(ticket).loginAs(attendant)
    quote.assertStatus(200)
    quote.assertBodyContains({
      data: { subtotal: 34, lineDiscount: 2, manualDiscount: 1, surcharge: 3.4, total: 36.4 },
    })

    // The lines' discounts count in the attendants' limit (10% of R$ 36).
    const over = await client
      .post(`${base}/orders/quote`)
      .json({ ...ticket, discount: { type: 'amount', value: 2 } })
      .loginAs(attendant)
    over.assertStatus(403)
    over.assertBodyContains({ code: 'E_DISCOUNT_LIMIT' })

    const sent = await client
      .post(`${base}/orders`)
      .json({ customer: { name: 'Balcão' }, ...ticket, counterMethod: 'cash', amount: 36.4 })
      .loginAs(attendant)
    sent.assertStatus(200)
    sent.assertBodyContains({
      data: {
        subtotal: 34,
        manualDiscount: 1,
        surcharge: 3.4,
        surchargeReason: 'Embalagem',
        total: 36.4,
        paymentStatus: 'paid',
      },
    })
    const id = sent.body().data.id
    const line = await OrderItem.query().where({ orderId: id, itemId: carne.id }).firstOrFail()
    assert.include(line.serialize(), { total: 28, discount: 2, discountReason: 'Amassado' })

    const detail = await client.get(`${base}/orders/${id}`).loginAs(manager)
    assert.deepEqual(detail.body().data.surchargeBy, { id: attendant.id, name: 'Caio Caixa' })
    assert.equal(detail.body().data.receipts[0].amount, 36.4)

    // Reports: by hand counts the line's and the order's; the surcharge apart.
    const report = await client
      .get(`${base}/reports/sales?from=${today()}&to=${today()}`)
      .loginAs(manager)
    assert.include(report.body().data.discounts, { manual: 3, total: 3, orders: 1 })
    assert.deepEqual(report.body().data.discounts.surcharges, { total: 3.4, orders: 1 })
    assert.equal(report.body().data.summary.revenue, 36.4)
  })

  test('customers and partners never send discounts by hand', async ({ client, assert }) => {
    const { store, carne } = await setup()
    const placed = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer,
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 1, discount: { type: 'percent', value: 100 } }],
      surcharge: { type: 'amount', value: 5 },
    })
    placed.assertStatus(200)
    const order = await Order.findByOrFail('publicToken', placed.body().data.publicToken)
    assert.equal(order.total, 15)
    assert.equal(order.surcharge, 0)
  })

  test('"Adicionar valor" on the board: before receiving, once, any front of house', async ({
    client,
    assert,
  }) => {
    const { store, carne, attendant, manager, other, base } = await setup()
    const sent = await client
      .post(`${base}/orders`)
      .json({ customer: { name: 'Balcão' }, lines: [{ itemId: carne.id, quantity: 2 }] })
      .loginAs(attendant)
    const id = sent.body().data.id

    const added = await client
      .put(`${base}/orders/${id}/surcharge`)
      .json({ surcharge: { type: 'amount', value: 50, reason: 'Item fora do cardápio' } })
      .loginAs(attendant)
    added.assertStatus(200)
    added.assertBodyContains({
      data: { surcharge: 50, surchargeReason: 'Item fora do cardápio', total: 80, amountDue: 80 },
    })
    // Again (a retry): nothing changes.
    const again = await client
      .put(`${base}/orders/${id}/surcharge`)
      .json({ surcharge: { type: 'amount', value: 50, reason: 'Item fora do cardápio' } })
      .loginAs(attendant)
    again.assertBodyContains({ data: { total: 80 } })

    // A discount afterwards keeps the surcharge on top.
    const discounted = await client
      .put(`${base}/orders/${id}/discount`)
      .json({ discount: { type: 'amount', value: 3 } })
      .loginAs(attendant)
    discounted.assertBodyContains({ data: { manualDiscount: 3, surcharge: 50, total: 77 } })

    const removed = await client
      .put(`${base}/orders/${id}/surcharge`)
      .json({ surcharge: null })
      .loginAs(manager)
    removed.assertBodyContains({ data: { surcharge: 0, surchargeReason: null, total: 27 } })

    // Another store's manager, and the kitchen, can't.
    const kitchen = await createUser()
    await linkUser(store, kitchen, StoreRole.KITCHEN)
    const byKitchen = await client
      .put(`${base}/orders/${id}/surcharge`)
      .json({ surcharge: { type: 'amount', value: 1 } })
      .loginAs(kitchen)
    byKitchen.assertStatus(403)
    const outsider = await createUser()
    await linkUser(other.store, outsider, StoreRole.MANAGER)
    const foreign = await client
      .put(`${base}/orders/${id}/surcharge`)
      .json({ surcharge: { type: 'amount', value: 1 } })
      .loginAs(outsider)
    foreign.assertStatus(403)

    await client.post(`${base}/orders/${id}/payment`).json({ method: 'cash' }).loginAs(attendant)
    const paid = await client
      .put(`${base}/orders/${id}/surcharge`)
      .json({ surcharge: { type: 'amount', value: 1 } })
      .loginAs(manager)
    paid.assertStatus(409)
    paid.assertBodyContains({ code: 'E_ALREADY_PAID' })
    const kept = await Order.findOrFail(id)
    assert.equal(kept.total, 27)
  })

  test("the board's discount counts the lines' given at the POS", async ({ client }) => {
    const { carne, attendant, base } = await setup()
    const sent = await client
      .post(`${base}/orders`)
      .json({
        customer: { name: 'Balcão' },
        lines: [{ itemId: carne.id, quantity: 2, discount: { type: 'amount', value: 2 } }],
      })
      .loginAs(attendant)
    sent.assertStatus(200)
    // R$ 3 allowed of R$ 30: R$ 2 went on the line, so R$ 1,50 more is too much.
    const over = await client
      .put(`${base}/orders/${sent.body().data.id}/discount`)
      .json({ discount: { type: 'amount', value: 1.5 } })
      .loginAs(attendant)
    over.assertStatus(403)
    over.assertBodyContains({ code: 'E_DISCOUNT_LIMIT' })
  })

  test("a promotion starting tells its store's screens within the minute", async ({
    assert,
    cleanup,
  }) => {
    const { store, pastries, other } = await setup()
    const now = DateTime.now().setZone(BUSINESS_TIMEZONE)
    const promotion = await Promotion.create({
      storeId: store.id,
      name: 'Happy hour',
      discountType: 'percent',
      value: 10,
      startTime: now.toFormat('HH:mm'),
      endTime: now.plus({ hours: 2 }).toFormat('HH:mm'),
    })
    await promotion.related('categories').attach([pastries.id])
    // All day: it was running already, nothing to tell.
    const always = await Promotion.create({
      storeId: other.store.id,
      name: 'Sempre',
      discountType: 'percent',
      value: 10,
    })
    await always.related('categories').attach([other.carne.categoryId])

    const broadcasts: unknown[] = []
    cleanup(transmit.on('broadcast', ({ payload }) => broadcasts.push(payload)))
    await redis.set('promotions:windows:checked-at', now.minus({ minutes: 2 }).toISO()!)
    cleanup(async () => {
      await redis.del('promotions:windows:checked-at')
    })
    await runJob(AnnouncePromotionWindows, {})
    assert.deepEqual(broadcasts, [{ type: 'menu.changed', storeId: store.id }])

    // The next minute nothing turned.
    broadcasts.length = 0
    await runJob(AnnouncePromotionWindows, {})
    assert.lengthOf(broadcasts, 0)
  })
})

test.group('Leve N, pague M and coupons for some items', (group) => {
  group.each.setup(() => emptyDatabase)

  test('a bundle: the cheapest of every 3 pastries goes free, on the menu, the quote and the order', async ({
    client,
    assert,
  }) => {
    const { store, pastries, carne, queijo, coca, manager, attendant, base } = await setup()
    const created = await client
      .post(`${base}/promotions`)
      .json({
        ...promotionBody({ name: 'Leve 3, pague 2', categoryIds: [pastries.id] }),
        kind: 'bundle',
        discountType: undefined,
        value: undefined,
        buyQuantity: 3,
        payQuantity: 2,
      })
      .loginAs(manager)
    created.assertStatus(200)
    created.assertBodyContains({
      data: { kind: 'bundle', buyQuantity: 3, payQuantity: 2, label: 'Leve 3, pague 2' },
    })

    const menu = await client.get(`/api/v1/public/menu/${store.slug}`)
    const item = menu
      .body()
      .data.categories.flatMap((category: { items: { id: string }[] }) => category.items)
      .find((candidate: { id: string }) => candidate.id === carne.id)
    assert.equal(item.price, 15)
    assert.deepEqual(
      item.bundles.map((bundle: { label: string }) => bundle.label),
      ['Leve 3, pague 2']
    )

    // 2 × carne (15) + 1 × queijo (14) + a coca: the queijo goes free.
    const lines = [
      { itemId: carne.id, quantity: 2 },
      { itemId: queijo.id, quantity: 1 },
      { itemId: coca.id, quantity: 1 },
    ]
    const quote = await client.post(`${base}/orders/quote`).json({ lines }).loginAs(attendant)
    quote.assertStatus(200)
    quote.assertBodyContains({ data: { subtotal: 36, promotionSavings: 14, total: 36 } })

    const pos = await client
      .post(`${base}/orders`)
      .json({ customer: { name: 'Balcão' }, lines, counterMethod: 'pix', amount: 36 })
      .loginAs(attendant)
    pos.assertStatus(200)
    const items = await OrderItem.query().where('orderId', pos.body().data.id).orderBy('id')
    const queijoLine = items.find((line) => line.itemId === queijo.id)!
    assert.equal(queijoLine.promotionDiscount, 14)
    assert.equal(queijoLine.total, 0)
    assert.equal(queijoLine.promotionName, 'Leve 3, pague 2')

    const report = await client
      .get(`${base}/reports/sales?from=${today()}&to=${today()}`)
      .loginAs(manager)
    assert.equal(report.body().data.discounts.promotions, 14)

    // The rule is checked.
    const refused = await client
      .post(`${base}/promotions`)
      .json({
        ...promotionBody({ categoryIds: [pastries.id] }),
        kind: 'bundle',
        buyQuantity: 2,
        payQuantity: 2,
      })
      .loginAs(manager)
    refused.assertStatus(422)
  })

  test('a coupon for some items counts only their lines; the minimum counts the whole order', async ({
    client,
    assert,
  }) => {
    const { store, carne, coca, manager, other, base } = await setup()
    const drinks = await coca.related('category').query().firstOrFail()
    const created = await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'BEBIDA50', value: 50, minSubtotal: 20, categoryIds: [drinks.id] }))
      .loginAs(manager)
    created.assertStatus(200)
    created.assertBodyContains({ data: { categories: [{ id: drinks.id, name: 'Bebidas' }] } })

    const quote = await client.post(`/api/v1/public/menu/${store.slug}/quote`).json({
      lines: [
        { itemId: carne.id, quantity: 1 },
        { itemId: coca.id, quantity: 1 },
      ],
      couponCode: 'BEBIDA50',
    })
    quote.assertStatus(200)
    // 50% of the coca (6), on a 21 order.
    quote.assertBodyContains({
      data: { subtotal: 21, couponDiscount: 3, total: 18, coupon: { categoryIds: [drinks.id] } },
    })

    const without = await client.post(`/api/v1/public/menu/${store.slug}/quote`).json({
      lines: [{ itemId: carne.id, quantity: 2 }],
      couponCode: 'BEBIDA50',
    })
    without.assertStatus(422)
    assert.equal(without.body().code, 'E_COUPON_NOT_ELIGIBLE')

    // Another store's items are never linked.
    const foreign = await client
      .post(`${base}/coupons`)
      .json(couponBody({ code: 'OUTRO', itemIds: [other.carne.id] }))
      .loginAs(manager)
    foreign.assertStatus(422)
    assert.equal(foreign.body().code, 'E_INVALID_COUPON_TARGET')
    assert.equal(
      await Coupon.query()
        .where('code', 'OUTRO')
        .count('* as total')
        .then((r) => Number(r[0].$extras.total)),
      0
    )

    // Its category deleted, the coupon covers nothing: never the whole order.
    await drinks.delete()
    const gone = await client.post(`/api/v1/public/menu/${store.slug}/quote`).json({
      lines: [{ itemId: carne.id, quantity: 2 }],
      couponCode: 'BEBIDA50',
    })
    gone.assertStatus(422)
    assert.equal(gone.body().code, 'E_COUPON_NOT_ELIGIBLE')
  })
})
