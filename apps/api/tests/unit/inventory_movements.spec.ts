import { test } from '@japa/runner'
import StockMovementType from '#enums/stock_movement_type'
import {
  assertOneEntryPerIngredient,
  movementDelta,
  roundQuantity,
  stockAfter,
} from '#inventory/movements'
import { refusalOf } from '#tests/helpers/errors'

test.group('Manual stock entries', () => {
  test('a purchase adds, a waste takes, a count sets the stock', ({ assert }) => {
    assert.equal(movementDelta(StockMovementType.PURCHASE, 1000, 250), 1000)
    assert.equal(movementDelta(StockMovementType.WASTE, 100, 250), -100)
    assert.equal(movementDelta(StockMovementType.ADJUSTMENT, 400, 250), 150)
    assert.equal(stockAfter(StockMovementType.PURCHASE, 1000, 0), 1000)
    assert.equal(stockAfter(StockMovementType.WASTE, 3, 2), -1)
    assert.equal(stockAfter(StockMovementType.ADJUSTMENT, 0, 12), 0)
  })

  test('quantities keep three decimals', ({ assert }) => {
    assert.equal(roundQuantity(0.1 + 0.2), 0.3)
    assert.equal(stockAfter(StockMovementType.PURCHASE, 0.0004, 1.2), 1.2)
  })

  test('entries recorded together name each ingredient once', ({ assert }) => {
    assert.isUndefined(
      refusalOf(() => assertOneEntryPerIngredient([{ ingredientId: 1 }, { ingredientId: 2 }]))
    )
    assert.equal(
      refusalOf(() => assertOneEntryPerIngredient([{ ingredientId: 1 }, { ingredientId: 1 }])),
      'E_DUPLICATE_INGREDIENT'
    )
  })
})
