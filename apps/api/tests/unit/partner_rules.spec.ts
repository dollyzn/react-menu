import { test } from '@japa/runner'
import OrderStatus from '#enums/order_status'
import PartnerCancelPolicy from '#enums/partner_cancel_policy'
import PartnerCommissionType from '#enums/partner_commission_type'
import { DateTime } from 'luxon'
import PartnerCatalogMode from '#enums/partner_catalog_mode'
import PaymentStatus from '#enums/payment_status'
import type AppException from '#exceptions/app_exception'
import { partnerActions, partnerStage } from '#partners/board'
import {
  assertPartnerMayAsk,
  assertPartnerMayCancel,
  partnerCancelOption,
} from '#partners/cancel_policy'
import { sellsItem } from '#partners/catalog'
import { assertCommissionRule, commissionFor } from '#partners/commission'
import { addDays, asDay, daysBetween, period, previousPeriod } from '#partners/period'

/** The error code a rule throws (undefined when it passes). */
function codeOf(run: () => unknown) {
  try {
    run()
  } catch (error) {
    return (error as AppException).code
  }
}

test.group('commissionFor', () => {
  test('percent of the subtotal, to the cent', ({ assert }) => {
    const rule = { type: PartnerCommissionType.PERCENT, value: 10 }
    assert.equal(commissionFor(rule, { subtotal: 45, units: 3 }), 4.5)
    assert.equal(commissionFor(rule, { subtotal: 100.05, units: 1 }), 10.01)
    assert.equal(commissionFor({ ...rule, value: 12.5 }, { subtotal: 33.3, units: 2 }), 4.16)
    assert.equal(commissionFor(rule, { subtotal: 0, units: 0 }), 0)
  })

  test('a fixed value for each unit', ({ assert }) => {
    const rule = { type: PartnerCommissionType.PER_UNIT, value: 1.5 }
    assert.equal(commissionFor(rule, { subtotal: 80, units: 4 }), 6)
    assert.equal(commissionFor({ ...rule, value: 0.1 }, { subtotal: 10, units: 3 }), 0.3)
  })
})

test.group('partnerCancelOption', () => {
  const unpaid = { status: OrderStatus.PENDING_PAYMENT, amountPaid: 0 }
  const at = (status: OrderStatus) => ({ status, amountPaid: 20 })

  test('an unpaid order can always be dropped', ({ assert }) => {
    for (const policy of Object.values(PartnerCancelPolicy)) {
      assert.equal(partnerCancelOption(policy, unpaid), 'cancel')
    }
  })

  test('within the window cancel, past it ask', ({ assert }) => {
    const { NEVER, UNTIL_KITCHEN, UNTIL_READY } = PartnerCancelPolicy
    assert.equal(partnerCancelOption(NEVER, at(OrderStatus.RECEIVED)), 'request')
    assert.equal(partnerCancelOption(UNTIL_KITCHEN, at(OrderStatus.RECEIVED)), 'cancel')
    assert.equal(partnerCancelOption(UNTIL_KITCHEN, at(OrderStatus.PREPARING)), 'request')
    assert.equal(partnerCancelOption(UNTIL_READY, at(OrderStatus.RECEIVED)), 'cancel')
    assert.equal(partnerCancelOption(UNTIL_READY, at(OrderStatus.PREPARING)), 'cancel')
    assert.equal(partnerCancelOption(UNTIL_READY, at(OrderStatus.READY)), 'request')
  })

  test('nothing once handed over or cancelled', ({ assert }) => {
    for (const policy of Object.values(PartnerCancelPolicy)) {
      assert.equal(partnerCancelOption(policy, at(OrderStatus.COMPLETED)), 'none')
      assert.equal(partnerCancelOption(policy, at(OrderStatus.CANCELLED)), 'none')
    }
  })
})

test.group('commission rule', () => {
  test('a percentage goes up to 100; a value per unit has no limit', ({ assert }) => {
    const percent = { commissionType: PartnerCommissionType.PERCENT, commissionValue: 100 }
    assert.isUndefined(codeOf(() => assertCommissionRule(percent)))
    assert.equal(
      codeOf(() => assertCommissionRule({ ...percent, commissionValue: 101 })),
      'E_INVALID_COMMISSION'
    )
    assert.isUndefined(
      codeOf(() =>
        assertCommissionRule({
          commissionType: PartnerCommissionType.PER_UNIT,
          commissionValue: 150,
        })
      )
    )
  })
})

test.group('partner catalog', () => {
  test('the whole menu, or the chosen categories minus the items left out', ({ assert }) => {
    const all = {
      mode: PartnerCatalogMode.ALL,
      categoryIds: new Set<number>(),
      excludedItemIds: new Set<string>(),
    }
    assert.isTrue(sellsItem(all, { id: 'x', categoryId: 9 }))
    const selected = {
      mode: PartnerCatalogMode.SELECTED,
      categoryIds: new Set([1]),
      excludedItemIds: new Set(['caldo']),
    }
    assert.isTrue(sellsItem(selected, { id: 'pastel', categoryId: 1 }))
    assert.isFalse(sellsItem(selected, { id: 'caldo', categoryId: 1 }))
    assert.isFalse(sellsItem(selected, { id: 'suco', categoryId: 2 }))
  })
})

test.group('partner board', () => {
  const order = {
    status: OrderStatus.READY,
    paymentStatus: PaymentStatus.PAID,
    amountDue: 0,
    partnerDeliveredAt: null as DateTime | null,
  }

  test('the stage of each status, handed to the customer or not', ({ assert }) => {
    assert.equal(
      partnerStage({ ...order, status: OrderStatus.PENDING_PAYMENT }),
      'awaiting_payment'
    )
    assert.equal(partnerStage({ ...order, status: OrderStatus.PREPARING }), 'in_kitchen')
    assert.equal(partnerStage(order), 'ready')
    assert.equal(partnerStage({ ...order, status: OrderStatus.COMPLETED }), 'with_partner')
    assert.equal(
      partnerStage({ ...order, status: OrderStatus.COMPLETED, partnerDeliveredAt: DateTime.now() }),
      'delivered'
    )
  })

  test('cancel within the window unless the machine has its charge; ask once past it', ({
    assert,
  }) => {
    const none = { chargeWaiting: false, requestPending: false }
    assert.isTrue(partnerActions(order, { option: 'cancel', ...none }).cancel)
    assert.isFalse(partnerActions(order, { option: 'cancel', ...none, chargeWaiting: true }).cancel)
    assert.isTrue(partnerActions(order, { option: 'request', ...none }).requestCancel)
    assert.isFalse(
      partnerActions(order, { option: 'request', ...none, requestPending: true }).requestCancel
    )
    assert.isFalse(partnerActions(order, { option: 'none', ...none }).requestCancel)
  })

  test('charge while waiting for the machine; deliver once the store handed it over', ({
    assert,
  }) => {
    const cancel = { option: 'none' as const, chargeWaiting: false, requestPending: false }
    const unpaid = {
      ...order,
      status: OrderStatus.PENDING_PAYMENT,
      paymentStatus: PaymentStatus.PENDING,
      amountDue: 20,
    }
    assert.isTrue(partnerActions(unpaid, cancel).charge)
    assert.isFalse(partnerActions(order, cancel).charge)
    assert.isTrue(partnerActions({ ...order, status: OrderStatus.COMPLETED }, cancel).deliver)
    assert.isFalse(
      partnerActions(
        { ...order, status: OrderStatus.COMPLETED, partnerDeliveredAt: DateTime.now() },
        cancel
      ).deliver
    )
  })

  test('cancelling and asking say why not', ({ assert }) => {
    const ready = { status: OrderStatus.READY }
    assert.equal(
      codeOf(() => assertPartnerMayCancel('request', ready)),
      'E_CANCEL_REQUIRES_APPROVAL'
    )
    assert.equal(
      codeOf(() => assertPartnerMayCancel('none', ready)),
      'E_NOT_CANCELLABLE'
    )
    assert.isUndefined(codeOf(() => assertPartnerMayCancel('cancel', ready)))
    assert.equal(
      codeOf(() => assertPartnerMayAsk('cancel', ready)),
      'E_CAN_CANCEL'
    )
    assert.isUndefined(codeOf(() => assertPartnerMayAsk('request', ready)))
  })
})

test.group('partner periods', () => {
  test('a from~to period keeps only real days', ({ assert }) => {
    assert.deepEqual(period('2026-11-01~2026-11-30'), { from: '2026-11-01', to: '2026-11-30' })
    assert.deepEqual(period('~2026-11-30'), { from: undefined, to: '2026-11-30' })
    assert.deepEqual(period('2026-02-30~nada'), { from: undefined, to: undefined })
    assert.deepEqual(period(undefined), { from: undefined, to: undefined })
  })

  test('calendar math and the previous period of the same length', ({ assert }) => {
    assert.equal(addDays('2026-03-01', -1), '2026-02-28')
    assert.equal(daysBetween('2026-11-01', '2026-11-30'), 30)
    assert.deepEqual(previousPeriod({ from: '2026-11-08', to: '2026-11-14' }), {
      from: '2026-11-01',
      to: '2026-11-07',
    })
  })

  test('a day from Vine (local midnight) or from text', ({ assert }) => {
    assert.equal(asDay(new Date(2026, 10, 9)), '2026-11-09')
    assert.equal(asDay('2026-11-09T00:00:00'), '2026-11-09')
  })
})
