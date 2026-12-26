import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import OrderChannel from '#enums/order_channel'
import OrderStatus from '#enums/order_status'
import PaymentMethod from '#enums/payment_method'
import PaymentStatus from '#enums/payment_status'
import { orderFlow, type FlowInput } from '#orders/flow'
import {
  assertCanPayLater,
  assertChargeableTogether,
  assertDiscardable,
  assertOneCustomer,
  customerPhone,
} from '#orders/guards'
import { refusalOf } from '#tests/helpers/errors'

const pos = (extra: Partial<FlowInput> = {}): FlowInput => ({
  channel: OrderChannel.POS,
  paymentMethod: PaymentMethod.COUNTER,
  ...extra,
})
const holdsForMachine = { pointKitchenAfterPayment: true }
const kitchenAtOnce = { pointKitchenAfterPayment: false }
const phone = '5511987654321'

test.group('orderFlow', () => {
  test('a POS order paid at the counter, or to receive later, goes to the kitchen', ({
    assert,
  }) => {
    assert.isTrue(orderFlow(pos({ counterMethod: 'cash' }), holdsForMachine, null).entersKitchen)
    assert.isTrue(orderFlow(pos(), holdsForMachine, null).entersKitchen)
  })

  test('a POS order charged on the machine waits only when the store says so', ({ assert }) => {
    const machine = pos({ payOnMachine: true })
    assert.isFalse(orderFlow(machine, holdsForMachine, null).entersKitchen)
    assert.isTrue(orderFlow(machine, kitchenAtOnce, null).entersKitchen)
  })

  test('online payments and partner orders wait for their payment', ({ assert }) => {
    const pix = { channel: OrderChannel.ONLINE, paymentMethod: PaymentMethod.PIX }
    assert.isFalse(orderFlow(pix, kitchenAtOnce, phone).entersKitchen)
    const counter = { channel: OrderChannel.ONLINE, paymentMethod: PaymentMethod.COUNTER }
    assert.isTrue(orderFlow(counter, kitchenAtOnce, phone).entersKitchen)
    const partner = { channel: OrderChannel.PARTNER, paymentMethod: PaymentMethod.COUNTER }
    assert.isFalse(orderFlow(partner, kitchenAtOnce, null).entersKitchen)
  })

  test('"pagar depois" only when nothing was received nor sent to the machine', ({ assert }) => {
    assert.isTrue(orderFlow(pos({ payLater: true }), kitchenAtOnce, phone).payLater)
    assert.isFalse(
      orderFlow(pos({ payLater: true, counterMethod: 'pix' }), kitchenAtOnce, phone).payLater
    )
    assert.isFalse(
      orderFlow(pos({ payLater: true, payOnMachine: true }), kitchenAtOnce, phone).payLater
    )
  })

  test('"pagar depois" and online orders need a phone', ({ assert }) => {
    assert.equal(
      refusalOf(() => orderFlow(pos({ payLater: true }), kitchenAtOnce, null)),
      'E_PHONE_REQUIRED'
    )
    const online = { channel: OrderChannel.ONLINE, paymentMethod: PaymentMethod.PIX }
    assert.equal(
      refusalOf(() => orderFlow(online, kitchenAtOnce, null)),
      'E_INVALID_PHONE'
    )
  })
})

test.group('order guards', () => {
  test('customerPhone: digits with the country code, null when empty, 422 when invalid', ({
    assert,
  }) => {
    assert.equal(customerPhone('(11) 98765-4321'), phone)
    assert.isNull(customerPhone(''))
    assert.isNull(customerPhone(null))
    assert.equal(
      refusalOf(() => customerPhone('12345')),
      'E_INVALID_PHONE'
    )
  })

  test('the counter discards only a POS order waiting for its payment with nothing received', ({
    assert,
  }) => {
    const held = {
      channel: OrderChannel.POS,
      status: OrderStatus.PENDING_PAYMENT,
      amountPaid: 0,
    }
    assert.isUndefined(refusalOf(() => assertDiscardable(held)))
    for (const order of [
      { ...held, amountPaid: 10 },
      { ...held, status: OrderStatus.RECEIVED },
      { ...held, channel: OrderChannel.ONLINE },
      { ...held, channel: OrderChannel.PARTNER },
    ]) {
      assert.equal(
        refusalOf(() => assertDiscardable(order)),
        'E_NOT_DISCARDABLE'
      )
    }
  })

  test('"pagar depois": not cancelled, not paid, not waiting for its payment', ({ assert }) => {
    const unpaid = {
      status: OrderStatus.READY,
      paymentStatus: PaymentStatus.PENDING,
      payLaterAt: null,
    }
    assert.isUndefined(refusalOf(() => assertCanPayLater(unpaid)))
    assert.equal(
      refusalOf(() => assertCanPayLater({ ...unpaid, status: OrderStatus.CANCELLED })),
      'E_ORDER_CANCELLED'
    )
    assert.equal(
      refusalOf(() => assertCanPayLater({ ...unpaid, paymentStatus: PaymentStatus.PAID })),
      'E_ALREADY_PAID'
    )
    const waiting = { ...unpaid, status: OrderStatus.PENDING_PAYMENT }
    assert.equal(
      refusalOf(() => assertCanPayLater(waiting)),
      'E_ORDER_NOT_IN_QUEUE'
    )
    // Already "pagar depois": correcting who to charge is allowed.
    assert.isUndefined(
      refusalOf(() => assertCanPayLater({ ...waiting, payLaterAt: DateTime.now() }))
    )
  })
})

test.group('several "pagar depois" orders together', () => {
  const owed = {
    number: 7,
    status: OrderStatus.COMPLETED,
    paymentStatus: PaymentStatus.PENDING,
    payLaterAt: DateTime.now(),
    partnerId: null,
  }

  test('one machine charge takes only orders handed over and still owed', ({ assert }) => {
    const refused = (extra: Partial<Parameters<typeof assertChargeableTogether>[0]>) =>
      refusalOf(() => assertChargeableTogether({ ...owed, ...extra }))
    assert.isUndefined(refused({}))
    assert.equal(refused({ payLaterAt: null }), 'E_NOT_PAY_LATER')
    assert.equal(refused({ paymentStatus: PaymentStatus.PAID }), 'E_ALREADY_PAID')
    assert.equal(refused({ status: OrderStatus.READY }), 'E_NOT_DELIVERED')
    assert.equal(refused({ partnerId: 'partner' }), 'E_PARTNER_ORDER')
  })

  test('they belong to one customer: the phone, or the name without one', ({ assert }) => {
    const ana = { customerPhone: phone, customerName: 'Ana' }
    const refused = (...orders: Parameters<typeof assertOneCustomer>[0]) =>
      refusalOf(() => assertOneCustomer(orders))
    assert.isUndefined(refused(ana, { ...ana, customerName: 'Ana Maria' }))
    assert.equal(refused(ana, { customerPhone: null, customerName: 'Ana' }), 'E_MIXED_CUSTOMERS')
  })
})
