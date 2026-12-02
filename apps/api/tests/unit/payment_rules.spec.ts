import { test } from '@japa/runner'
import OrderStatus from '#enums/order_status'
import PaymentStatus from '#enums/payment_status'
import type AppException from '#exceptions/app_exception'
import type Store from '#models/store'
import { assertAwaitingPayment, assertInstallments, chargeFor } from '#payments/checkout'
import { assertChargeable, pickTerminal } from '#payments/point'

/** The error a rule throws: its code, or its message when it has none (undefined when it passes). */
function errorOf(run: () => unknown) {
  try {
    run()
  } catch (error) {
    return (error as AppException).code ?? (error as Error).message
  }
}

/** A store passing 4% on credit and 2% on debit to the customer. */
const withFee = {
  cardFeeEnabled: true,
  cardCreditFeePercent: 4,
  cardDebitFeePercent: 2,
} as Store
const noFee = { cardFeeEnabled: false, cardCreditFeePercent: 0, cardDebitFeePercent: 0 } as Store

test.group('checkout rules', () => {
  test('only an order waiting for its payment is paid on its page', ({ assert }) => {
    const waiting = { status: OrderStatus.PENDING_PAYMENT, paymentStatus: PaymentStatus.PENDING }
    assert.isUndefined(errorOf(() => assertAwaitingPayment(waiting)))
    assert.equal(
      errorOf(() => assertAwaitingPayment({ ...waiting, status: OrderStatus.RECEIVED })),
      'E_NOT_PAYABLE'
    )
    assert.equal(
      errorOf(() => assertAwaitingPayment({ ...waiting, paymentStatus: PaymentStatus.PAID })),
      'E_NOT_PAYABLE'
    )
  })

  test('installments within the store limit, online and on the machine', ({ assert }) => {
    assert.isUndefined(errorOf(() => assertInstallments(3, 3, 'online')))
    assert.equal(
      errorOf(() => assertInstallments(2, 1, 'online')),
      'Esta loja aceita cartão só à vista.'
    )
    assert.equal(
      errorOf(() => assertInstallments(4, 3, 'machine')),
      'Esta loja parcela em até 3x na maquininha.'
    )
  })

  test('a card pays the order plus the fee of its type; Pix pays the order', ({ assert }) => {
    assert.deepEqual(chargeFor(withFee, 50, { card: true, amount: 52 }), { fee: 2, charged: 52 })
    assert.deepEqual(
      chargeFor(withFee, 50, { card: true, paymentTypeId: 'debit_card', amount: 51 }),
      { fee: 1, charged: 51 }
    )
    assert.deepEqual(chargeFor(withFee, 50, { card: false }), { fee: 0, charged: 50 })
    assert.deepEqual(chargeFor(noFee, 50, { card: true }), { fee: 0, charged: 50 })
  })

  test('a fee the customer never saw, or another total, is refused', ({ assert }) => {
    assert.equal(
      errorOf(() => chargeFor(withFee, 50, { card: true })),
      'E_AMOUNT_CHANGED'
    )
    assert.equal(
      errorOf(() => chargeFor(withFee, 50, { card: true, amount: 50 })),
      'E_AMOUNT_CHANGED'
    )
    assert.equal(
      errorOf(() => chargeFor(noFee, 50, { card: false, amount: 49.9 })),
      'E_AMOUNT_CHANGED'
    )
  })
})

test.group('card machine rules', () => {
  test('a cancelled or paid order is not charged', ({ assert }) => {
    const open = { status: OrderStatus.RECEIVED, paymentStatus: PaymentStatus.PENDING }
    assert.isUndefined(errorOf(() => assertChargeable(open)))
    assert.equal(
      errorOf(() => assertChargeable({ ...open, status: OrderStatus.CANCELLED })),
      'E_NOT_PAYABLE'
    )
    assert.equal(
      errorOf(() => assertChargeable({ ...open, paymentStatus: PaymentStatus.PAID })),
      'E_NOT_PAYABLE'
    )
  })

  test('the machine asked for, or the only one', ({ assert }) => {
    const balcao = { terminalId: 'A', name: 'Balcão' }
    const caixa = { terminalId: 'B', name: 'Caixa' }
    assert.equal(pickTerminal([balcao], undefined, false), balcao)
    assert.equal(pickTerminal([balcao, caixa], 'B', false), caixa)
    assert.equal(
      errorOf(() => pickTerminal([balcao, caixa], undefined, false)),
      'E_NO_TERMINAL'
    )
    assert.equal(
      errorOf(() => pickTerminal([balcao], 'C', false)),
      'E_NO_TERMINAL'
    )
  })

  test('with no machine, the message says whose is missing', ({ assert }) => {
    const missing = (forPartner: boolean) => {
      try {
        pickTerminal([], undefined, forPartner)
      } catch (error) {
        return (error as Error).message
      }
    }
    assert.match(missing(false)!, /Nenhuma maquininha ativa nesta loja/)
    assert.match(missing(true)!, /emprestada a este parceiro/)
  })
})
