import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import DiscountType from '#enums/discount_type'
import PromotionKind from '#enums/promotion_kind'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import {
  assertCouponRule,
  assertCouponUsable,
  couponDiscount,
  couponBase,
  normalizeCode,
  type CouponRule,
  type CouponUse,
} from '#discounts/coupons'
import {
  assertManualDiscountAllowed,
  manualDiscountAmount,
  orderTotals,
  surchargeAmount,
  withLineDiscounts,
} from '#discounts/manual'
import {
  applyBundles,
  assertPromotionRule,
  bestPromotion,
  discountStatus,
  isRunning,
  promotedPrice,
  promotionEndsAt,
  promotionLabel,
  windowTurned,
  type PromotionRule,
} from '#discounts/promotions'
import { priceLine, promotionSavings, withBundles, type PricingItem } from '#orders/pricing'
import { refusalOf } from '#tests/helpers/errors'

/** A Tuesday, 15:30 in São Paulo. */
const tuesday = DateTime.fromISO('2026-12-08T15:30', { zone: BUSINESS_TIMEZONE })

const promotion = (extra: Partial<PromotionRule> = {}): PromotionRule => ({
  id: 'promo',
  name: 'Terça do pastel',
  kind: PromotionKind.PRICE,
  discountType: DiscountType.PERCENT,
  value: 20,
  buyQuantity: null,
  payQuantity: null,
  weekdays: null,
  startTime: null,
  endTime: null,
  startsOn: null,
  endsOn: null,
  pausedAt: null,
  itemIds: [],
  categoryIds: [1],
  ...extra,
})

test.group('promotions: when they run', () => {
  test('every day and all day without limits', ({ assert }) => {
    assert.isTrue(isRunning(promotion(), tuesday))
  })

  test('only on its weekdays (0 = Sunday)', ({ assert }) => {
    assert.isTrue(isRunning(promotion({ weekdays: [2] }), tuesday))
    assert.isFalse(isRunning(promotion({ weekdays: [0, 6] }), tuesday))
  })

  test('inside its hours, the end excluded', ({ assert }) => {
    const happyHour = promotion({ startTime: '15:00', endTime: '18:00' })
    assert.isTrue(isRunning(happyHour, tuesday))
    assert.isFalse(isRunning(happyHour, tuesday.set({ hour: 18, minute: 0 })))
    assert.isFalse(isRunning(happyHour, tuesday.set({ hour: 14, minute: 59 })))
  })

  test('inside its dates, both included, in the business time zone', ({ assert }) => {
    assert.isTrue(isRunning(promotion({ startsOn: '2026-12-08', endsOn: '2026-12-08' }), tuesday))
    assert.isFalse(isRunning(promotion({ endsOn: '2026-12-07' }), tuesday))
    assert.isFalse(isRunning(promotion({ startsOn: '2026-12-09' }), tuesday))
    // 01:00 UTC on the 9th is still the 8th in São Paulo.
    const lateNight = DateTime.fromISO('2026-12-09T01:00', { zone: 'utc' })
    assert.isTrue(isRunning(promotion({ endsOn: '2026-12-08' }), lateNight))
  })

  test('past midnight: the hours after it belong to the day it started', ({ assert }) => {
    const night = promotion({ weekdays: [2], startTime: '22:00', endTime: '02:00' })
    assert.isTrue(isRunning(night, tuesday.set({ hour: 23, minute: 0 })))
    // Wednesday 01:00 is still Tuesday's promotion; Tuesday 01:00 is Monday's.
    assert.isTrue(isRunning(night, tuesday.plus({ days: 1 }).set({ hour: 1, minute: 0 })))
    assert.isFalse(isRunning(night, tuesday.set({ hour: 1, minute: 0 })))
    assert.isFalse(isRunning(night, tuesday.plus({ days: 1 }).set({ hour: 2, minute: 0 })))
    assert.isFalse(isRunning(night, tuesday.set({ hour: 21, minute: 59 })))
    // Until midnight.
    const evening = promotion({ startTime: '18:00', endTime: '00:00' })
    assert.isTrue(isRunning(evening, tuesday.set({ hour: 23, minute: 59 })))
    assert.isFalse(isRunning(evening, tuesday.set({ hour: 0, minute: 0 })))
    // Its last date counts by the day it started.
    const lastNight = promotion({ startTime: '22:00', endTime: '02:00', endsOn: '2026-12-08' })
    assert.isTrue(isRunning(lastNight, tuesday.plus({ days: 1 }).set({ hour: 1, minute: 0 })))
    assert.equal(
      promotionEndsAt(lastNight, tuesday.set({ hour: 23, minute: 0 }))?.toISO(),
      tuesday.plus({ days: 1 }).set({ hour: 2, minute: 0, second: 0, millisecond: 0 }).toISO()
    )
  })

  test('the window turned: started or stopped between two checks', ({ assert }) => {
    const happyHour = promotion({ startTime: '15:30', endTime: '17:00' })
    const before = tuesday.minus({ minutes: 1 })
    assert.isTrue(windowTurned(happyHour, before, tuesday))
    assert.isFalse(windowTurned(happyHour, tuesday, tuesday.plus({ minutes: 1 })))
    const end = tuesday.set({ hour: 17, minute: 0 })
    assert.isTrue(windowTurned(happyHour, end.minus({ minutes: 1 }), end))
    // All day, every day: never turns.
    assert.isFalse(windowTurned(promotion(), before, tuesday))
  })

  test('never while paused', ({ assert }) => {
    assert.isFalse(isRunning(promotion({ pausedAt: tuesday }), tuesday))
  })

  test('status: paused, ended, scheduled or active', ({ assert }) => {
    assert.equal(discountStatus(promotion({ pausedAt: tuesday }), tuesday), 'paused')
    assert.equal(discountStatus(promotion({ endsOn: '2026-12-01' }), tuesday), 'ended')
    assert.equal(discountStatus(promotion({ startsOn: '2026-12-20' }), tuesday), 'scheduled')
    // Outside its hours it is still active: `running` tells the hours apart.
    assert.equal(
      discountStatus(promotion({ startTime: '18:00', endTime: '20:00' }), tuesday),
      'active'
    )
    // After its last day, in its hours past midnight, it is still running.
    const lastNight = promotion({ startTime: '22:00', endTime: '02:00', endsOn: '2026-12-08' })
    const wednesday = tuesday.plus({ days: 1 })
    assert.equal(discountStatus(lastNight, wednesday.set({ hour: 1, minute: 0 })), 'active')
    assert.equal(discountStatus(lastNight, wednesday.set({ hour: 2, minute: 0 })), 'ended')
  })

  test("ends at today's hours or after its last day, whichever comes first", ({ assert }) => {
    const ends = promotionEndsAt(
      promotion({ startTime: '15:00', endTime: '18:00', endsOn: '2026-12-31' }),
      tuesday
    )
    assert.equal(ends?.toISO(), '2026-12-08T18:00:00.000-03:00')
    assert.equal(
      promotionEndsAt(promotion({ endsOn: '2026-12-08' }), tuesday)?.toISO(),
      '2026-12-09T00:00:00.000-03:00'
    )
    assert.isNull(promotionEndsAt(promotion(), tuesday))
  })

  test('all day on some weekdays: ends at the first day that is not one of them', ({ assert }) => {
    assert.equal(
      promotionEndsAt(promotion({ weekdays: [2] }), tuesday)?.toISO(),
      '2026-12-09T00:00:00.000-03:00'
    )
    // Tuesday and Wednesday: on Thursday.
    assert.equal(
      promotionEndsAt(promotion({ weekdays: [2, 3] }), tuesday)?.toISO(),
      '2026-12-10T00:00:00.000-03:00'
    )
    assert.isNull(promotionEndsAt(promotion({ weekdays: [0, 1, 2, 3, 4, 5, 6] }), tuesday))
  })
})

test.group('promotions: prices', () => {
  test('a percent to the cent, half up', ({ assert }) => {
    assert.equal(promotedPrice(7.99, { discountType: DiscountType.PERCENT, value: 20 }), 6.39)
    assert.equal(promotedPrice(10, { discountType: DiscountType.PERCENT, value: 12.5 }), 8.75)
    assert.equal(promotedPrice(10, { discountType: DiscountType.PERCENT, value: 100 }), 0)
  })

  test('an amount off each unit, never below zero', ({ assert }) => {
    assert.equal(promotedPrice(10, { discountType: DiscountType.AMOUNT, value: 2.5 }), 7.5)
    assert.equal(promotedPrice(3, { discountType: DiscountType.AMOUNT, value: 5 }), 0)
  })

  test('the best promotion of an item wins; they never add up', ({ assert }) => {
    const pastel = { id: 'carne', categoryId: 1, price: 10 }
    const best = bestPromotion(pastel, [
      promotion({ id: 'a', name: 'Categoria', value: 10 }),
      promotion({ id: 'b', name: 'Item', categoryIds: [], itemIds: ['carne'], value: 30 }),
      promotion({ id: 'c', name: 'Outra categoria', categoryIds: [2], value: 90 }),
    ])
    assert.deepEqual(best, { promotion: { id: 'b', name: 'Item' }, price: 7, listPrice: 10 })
    assert.isNull(bestPromotion({ ...pastel, categoryId: 3 }, [promotion()]))
    // A promotion that wouldn't lower it (a free item already) is none.
    assert.isNull(bestPromotion({ ...pastel, price: 0 }, [promotion()]))
  })

  test('labels for the menu', ({ assert }) => {
    assert.equal(promotionLabel({ discountType: DiscountType.PERCENT, value: 12.5 }), '-12,5%')
    assert.equal(
      promotionLabel({ discountType: DiscountType.AMOUNT, value: 2 }).replace(/\s/g, ' '),
      '-R$ 2,00'
    )
  })

  test('the order line takes the promotion on the item, not on its add-ons', ({ assert }) => {
    const item: PricingItem = {
      id: 'carne',
      name: 'Pastel de Carne',
      price: 10,
      isAvailable: true,
      categoryId: 1,
      addons: [{ id: 'bacon', name: 'Bacon', price: 3, isAvailable: true, $extras: {} }],
      optionGroups: [],
    }
    const line = priceLine(
      item,
      { itemId: 'carne', quantity: 2, addonIds: ['bacon'] },
      { items: new Set(), addons: new Set() },
      [promotion()]
    )
    assert.equal(line.unitPrice, 8)
    assert.equal(line.listUnitPrice, 10)
    assert.deepEqual(line.promotion, { id: 'promo', name: 'Terça do pastel' })
    assert.equal(line.total, 22)
    assert.equal(promotionSavings([line]), 4)

    const plain = priceLine(
      item,
      { itemId: 'carne', quantity: 1 },
      { items: new Set(), addons: new Set() }
    )
    assert.equal(plain.unitPrice, 10)
    assert.isNull(plain.listUnitPrice)
    assert.isNull(plain.promotion)
  })

  test("the managers' rule", ({ assert }) => {
    const valid = {
      discountType: DiscountType.PERCENT,
      value: 20,
      startTime: null,
      endTime: null,
      startsOn: null,
      endsOn: null,
      weekdays: null,
      itemIds: [],
      categoryIds: [1],
    }
    assert.isUndefined(refusalOf(() => assertPromotionRule(valid)))
    assert.equal(
      refusalOf(() => assertPromotionRule({ ...valid, value: 120 })),
      'E_INVALID_DISCOUNT'
    )
    assert.equal(
      refusalOf(() => assertPromotionRule({ ...valid, startTime: '18:00', endTime: '18:00' })),
      'E_INVALID_PROMOTION'
    )
    // An end before the start goes past midnight.
    assert.isUndefined(
      refusalOf(() => assertPromotionRule({ ...valid, startTime: '22:00', endTime: '02:00' }))
    )
    assert.equal(
      refusalOf(() => assertPromotionRule({ ...valid, startTime: '18:00' })),
      'E_INVALID_PROMOTION'
    )
    assert.equal(
      refusalOf(() =>
        assertPromotionRule({ ...valid, startsOn: '2026-12-10', endsOn: '2026-12-01' })
      ),
      'E_INVALID_DISCOUNT'
    )
    assert.equal(
      refusalOf(() => assertPromotionRule({ ...valid, weekdays: [] })),
      'E_INVALID_PROMOTION'
    )
    assert.equal(
      refusalOf(() => assertPromotionRule({ ...valid, categoryIds: [] })),
      'E_INVALID_PROMOTION'
    )
  })
})

const coupon = (extra: Partial<CouponRule> = {}): CouponRule => ({
  code: 'BEMVINDO',
  discountType: DiscountType.PERCENT,
  value: 10,
  maxDiscount: null,
  minSubtotal: null,
  startsOn: null,
  endsOn: null,
  usageLimit: null,
  perCustomerLimit: null,
  firstOrderOnly: false,
  pausedAt: null,
  scoped: false,
  itemIds: [],
  categoryIds: [],
  ...extra,
})

const use = (extra: Partial<CouponUse> = {}): CouponUse => ({
  now: tuesday,
  subtotal: 50,
  eligible: 50,
  covers: true,
  uses: 0,
  phone: null,
  customerUses: 0,
  customerOrders: 0,
  ...extra,
})

test.group('coupons', () => {
  test('codes in capitals, without spaces around', ({ assert }) => {
    assert.equal(normalizeCode('  bemVindo10 '), 'BEMVINDO10')
  })

  test('the discount: a percent up to its maximum, or an amount, never more than the order', ({
    assert,
  }) => {
    assert.equal(couponDiscount(coupon(), 45.55), 4.56)
    assert.equal(couponDiscount(coupon({ maxDiscount: 3 }), 45.55), 3)
    assert.equal(couponDiscount(coupon({ discountType: DiscountType.AMOUNT, value: 5 }), 45), 5)
    assert.equal(couponDiscount(coupon({ discountType: DiscountType.AMOUNT, value: 50 }), 12), 12)
  })

  test('usable on a plain order', ({ assert }) => {
    assert.isUndefined(refusalOf(() => assertCouponUsable(coupon(), use())))
  })

  test('refused when paused, early, late or used up', ({ assert }) => {
    assert.equal(
      refusalOf(() => assertCouponUsable(coupon({ pausedAt: tuesday }), use())),
      'E_COUPON_INVALID'
    )
    assert.equal(
      refusalOf(() => assertCouponUsable(coupon({ startsOn: '2026-12-09' }), use())),
      'E_COUPON_NOT_STARTED'
    )
    assert.equal(
      refusalOf(() => assertCouponUsable(coupon({ endsOn: '2026-12-07' }), use())),
      'E_COUPON_EXPIRED'
    )
    assert.isUndefined(refusalOf(() => assertCouponUsable(coupon({ endsOn: '2026-12-08' }), use())))
    assert.equal(
      refusalOf(() => assertCouponUsable(coupon({ usageLimit: 3 }), use({ uses: 3 }))),
      'E_COUPON_EXHAUSTED'
    )
  })

  test('the minimum order, with what is missing', ({ assert }) => {
    try {
      assertCouponUsable(coupon({ minSubtotal: 60 }), use({ subtotal: 52.5 }))
      assert.fail('should refuse')
    } catch (error) {
      assert.equal(error.code, 'E_COUPON_MIN_SUBTOTAL')
      assert.deepEqual(error.details, { missing: 7.5 })
    }
  })

  test('per customer and first order need the phone', ({ assert }) => {
    const once = coupon({ perCustomerLimit: 1 })
    assert.equal(
      refusalOf(() => assertCouponUsable(once, use())),
      'E_COUPON_PHONE'
    )
    assert.isUndefined(refusalOf(() => assertCouponUsable(once, use({ phone: '5511987654321' }))))
    assert.equal(
      refusalOf(() => assertCouponUsable(once, use({ phone: '5511987654321', customerUses: 1 }))),
      'E_COUPON_USED'
    )
    const first = coupon({ firstOrderOnly: true })
    assert.equal(
      refusalOf(() =>
        assertCouponUsable(first, use({ phone: '5511987654321', customerOrders: 2 }))
      ),
      'E_COUPON_FIRST_ORDER'
    )
  })

  test("the managers' rule", ({ assert }) => {
    const valid = {
      discountType: DiscountType.PERCENT,
      value: 10,
      maxDiscount: 15,
      startsOn: null,
      endsOn: null,
    }
    assert.isUndefined(refusalOf(() => assertCouponRule(valid)))
    assert.equal(
      refusalOf(() => assertCouponRule({ ...valid, discountType: DiscountType.AMOUNT })),
      'E_INVALID_DISCOUNT'
    )
    assert.equal(
      refusalOf(() => assertCouponRule({ ...valid, value: 0 })),
      'E_INVALID_DISCOUNT'
    )
  })
})

test.group('manual discounts and totals', () => {
  test('a percent or an amount of what is left, never more', ({ assert }) => {
    assert.equal(manualDiscountAmount({ type: DiscountType.PERCENT, value: 10 }, 45.55), 4.56)
    assert.equal(manualDiscountAmount({ type: DiscountType.AMOUNT, value: 5 }, 45), 5)
    assert.equal(manualDiscountAmount({ type: DiscountType.AMOUNT, value: 50 }, 45), 45)
  })

  test("attendants up to the store's limit; managers any", ({ assert }) => {
    const base = { subtotal: 50, limitPercent: 10 }
    assert.isUndefined(
      refusalOf(() => assertManualDiscountAllowed({ ...base, amount: 5, manager: false }))
    )
    assert.equal(
      refusalOf(() => assertManualDiscountAllowed({ ...base, amount: 5.01, manager: false })),
      'E_DISCOUNT_LIMIT'
    )
    assert.isUndefined(
      refusalOf(() => assertManualDiscountAllowed({ ...base, amount: 50, manager: true }))
    )
    assert.equal(
      refusalOf(() =>
        assertManualDiscountAllowed({ ...base, limitPercent: 0, amount: 1, manager: false })
      ),
      'E_DISCOUNT_LIMIT'
    )
  })

  test('the coupon first, then the discount by hand; never below zero', ({ assert }) => {
    assert.deepEqual(orderTotals(50, 5, 4.5), {
      subtotal: 50,
      couponDiscount: 5,
      manualDiscount: 4.5,
      surcharge: 0,
      total: 40.5,
    })
    assert.deepEqual(orderTotals(10, 8, 5), {
      subtotal: 10,
      couponDiscount: 8,
      manualDiscount: 2,
      surcharge: 0,
      total: 0,
    })
  })

  test('the surcharge goes on top of what is left, even of a free order', ({ assert }) => {
    assert.deepEqual(orderTotals(50, 5, 4.5, 3), {
      subtotal: 50,
      couponDiscount: 5,
      manualDiscount: 4.5,
      surcharge: 3,
      total: 43.5,
    })
    assert.equal(orderTotals(10, 10, 0, 2).total, 2)
  })

  test('a surcharge: an amount, or a percent of the subtotal to the cent', ({ assert }) => {
    assert.equal(surchargeAmount({ type: DiscountType.AMOUNT, value: 2.5 }, 30), 2.5)
    assert.equal(surchargeAmount({ type: DiscountType.PERCENT, value: 10 }, 45.55), 4.56)
    assert.equal(
      refusalOf(() => surchargeAmount({ type: DiscountType.PERCENT, value: 101 }, 10)),
      'E_INVALID_DISCOUNT'
    )
  })

  test('line discounts: each off its own line, never more, with the reason kept', ({ assert }) => {
    const lines = withLineDiscounts(
      [{ total: 30 }, { total: 12 }, { total: 8 }],
      [
        { type: DiscountType.PERCENT, value: 10, reason: ' Amassado ' },
        null,
        { type: DiscountType.AMOUNT, value: 20 },
      ]
    )
    assert.deepEqual(
      lines.map(({ total, discount, discountReason }) => ({ total, discount, discountReason })),
      [
        { total: 27, discount: 3, discountReason: 'Amassado' },
        { total: 12, discount: 0, discountReason: null },
        { total: 0, discount: 8, discountReason: null },
      ]
    )
  })
})

test.group('leve N, pague M', () => {
  const bundle = (extra: Partial<PromotionRule> = {}) =>
    promotion({
      id: 'leve3',
      name: 'Leve 3, pague 2',
      kind: PromotionKind.BUNDLE,
      value: 0,
      buyQuantity: 3,
      payQuantity: 2,
      ...extra,
    })
  const line = (
    id: string,
    price: number,
    quantity: number,
    unitPrice = price,
    categoryId = 1
  ) => ({
    item: { id, categoryId, price },
    unitPrice,
    quantity,
  })

  test('of every 3 units of the items it covers, in any line, the cheapest goes free', ({
    assert,
  }) => {
    const results = applyBundles(
      [line('carne', 10, 2), line('queijo', 8, 2), line('coca', 6, 1, 6, 2)],
      [bundle()]
    )
    // 4 pastéis: one group of 3, one unit free (the R$ 8 one); the drink isn't covered.
    assert.deepEqual(
      results.map((result) => result?.discount ?? null),
      [null, 8, null]
    )
    assert.equal(results[1]?.promotion.name, 'Leve 3, pague 2')
    // 6 units: two free, the two cheapest.
    assert.deepEqual(
      applyBundles([line('carne', 10, 3), line('queijo', 8, 3)], [bundle()]).map(
        (r) => r?.discount ?? null
      ),
      [null, 16]
    )
    // Short of a group: nothing.
    assert.deepEqual(applyBundles([line('carne', 10, 2)], [bundle()]), [null])
  })

  test('never on top of a price promotion: the one that gives more wins', ({ assert }) => {
    // 20% off each of 3 × R$ 10 = R$ 6; leve 3 pague 2 = R$ 10: the bundle takes them at R$ 10.
    assert.equal(applyBundles([line('carne', 10, 3, 8)], [bundle(), promotion()])[0]?.discount, 10)
    // 50% off = R$ 15 beats R$ 10 free: the price promotion stays.
    assert.deepEqual(applyBundles([line('carne', 10, 3, 5)], [bundle()]), [null])
  })

  test('a line with a price promotion and no free unit keeps it, unless it completes a group', ({
    assert,
  }) => {
    // 3 queijos at R$ 18 and a carne at 50% (R$ 20 → R$ 10): the bundle frees a queijo and
    // leaves the carne at R$ 10, not R$ 20.
    assert.deepEqual(
      applyBundles([line('queijo', 18, 3), line('carne', 20, 1, 10)], [bundle()]).map(
        (r) => r?.discount ?? null
      ),
      [18, null]
    )
    // 2 queijos and the carne: the carne completes the group; R$ 18 free beats its R$ 10 off.
    const results = applyBundles([line('queijo', 18, 2), line('carne', 20, 1, 10)], [bundle()])
    assert.deepEqual(
      results.map((r) => r?.discount ?? null),
      [18, 0]
    )
    assert.equal(results[1]?.promotion.id, 'leve3')
  })

  test('two bundles that give the same: the smaller id, as the web does', ({ assert }) => {
    const results = applyBundles([line('carne', 10, 3)], [bundle({ id: 'b' }), bundle({ id: 'a' })])
    assert.equal(results[0]?.promotion.id, 'a')
  })

  test('a line belongs to one bundle: the one that gives more goes first', ({ assert }) => {
    const results = applyBundles(
      [line('carne', 10, 4)],
      [bundle(), bundle({ id: 'leve2', name: 'Leve 2, pague 1', buyQuantity: 2, payQuantity: 1 })]
    )
    assert.deepEqual(results[0], {
      promotion: { id: 'leve2', name: 'Leve 2, pague 1' },
      discount: 20,
    })
  })

  test('the order lines: sold at the list price, the free units off the total, add-ons paid', ({
    assert,
  }) => {
    const item: PricingItem = {
      id: 'carne',
      name: 'Pastel de Carne',
      price: 10,
      isAvailable: true,
      categoryId: 1,
      addons: [{ id: 'bacon', name: 'Bacon', price: 3, isAvailable: true, $extras: {} }],
      optionGroups: [],
    }
    const none = { items: new Set<string>(), addons: new Set<string>() }
    const running = [bundle(), promotion({ value: 10 })]
    const [priced] = withBundles(
      [priceLine(item, { itemId: 'carne', quantity: 3, addonIds: ['bacon'] }, none, running)],
      running
    )
    assert.equal(priced.unitPrice, 10)
    assert.equal(priced.listUnitPrice, 10)
    assert.equal(priced.promotionDiscount, 10)
    assert.equal(priced.total, 29)
    assert.equal(promotionSavings([priced]), 10)
  })

  test("the managers' rule and the label", ({ assert }) => {
    const base = {
      kind: PromotionKind.BUNDLE,
      discountType: DiscountType.PERCENT,
      value: 0,
      startTime: null,
      endTime: null,
      startsOn: null,
      endsOn: null,
      weekdays: null,
      itemIds: ['carne'],
      categoryIds: [],
    }
    assert.doesNotThrow(() => assertPromotionRule({ ...base, buyQuantity: 3, payQuantity: 2 }))
    assert.equal(
      refusalOf(() => assertPromotionRule({ ...base, buyQuantity: 2, payQuantity: 2 })),
      'E_INVALID_PROMOTION'
    )
    assert.equal(
      refusalOf(() => assertPromotionRule({ ...base, buyQuantity: 3, payQuantity: 0 })),
      'E_INVALID_PROMOTION'
    )
    assert.equal(promotionLabel(bundle()), 'Leve 3, pague 2')
    // A bundle never lowers one unit's price.
    assert.isNull(bestPromotion({ id: 'carne', categoryId: 1, price: 10 }, [bundle()]))
  })
})

test.group('coupons for some items', () => {
  const lines = [
    { item: { id: 'carne', categoryId: 1 }, total: 20 },
    { item: { id: 'coca', categoryId: 2 }, total: 12 },
  ]

  test('count only the lines they cover; the whole order when they cover all', ({ assert }) => {
    const scoped = (extra: Partial<CouponRule>) => coupon({ scoped: true, ...extra })
    assert.deepEqual(couponBase(coupon(), lines), { eligible: 32, covers: true })
    assert.deepEqual(couponBase(scoped({ categoryIds: [2] }), lines), {
      eligible: 12,
      covers: true,
    })
    assert.deepEqual(couponBase(scoped({ itemIds: ['carne'], categoryIds: [2] }), lines), {
      eligible: 32,
      covers: true,
    })
    assert.equal(couponDiscount(scoped({ categoryIds: [2] }), 12), 1.2)
    // Its items and categories were all deleted: it covers nothing, never the whole order.
    assert.deepEqual(couponBase(scoped({}), lines), { eligible: 0, covers: false })
    // A covered line that came out free is still covered.
    const free = [{ item: { id: 'coca', categoryId: 2 }, total: 0 }]
    assert.deepEqual(couponBase(scoped({ categoryIds: [2] }), free), { eligible: 0, covers: true })
  })

  test('none of their items in the order: a clear refusal; the minimum counts the whole order', ({
    assert,
  }) => {
    assert.equal(
      refusalOf(() =>
        assertCouponUsable(
          coupon({ scoped: true, itemIds: ['x'] }),
          use({ eligible: 0, covers: false })
        )
      ),
      'E_COUPON_NOT_ELIGIBLE'
    )
    assert.doesNotThrow(() =>
      assertCouponUsable(coupon({ scoped: true, itemIds: ['x'] }), use({ eligible: 0 }))
    )
    assert.doesNotThrow(() =>
      assertCouponUsable(
        coupon({ scoped: true, categoryIds: [2], minSubtotal: 30 }),
        use({ subtotal: 32, eligible: 12 })
      )
    )
  })
})
