import { test } from '@japa/runner'
import StockMovementType from '#enums/stock_movement_type'
import {
  assertMovement,
  assertOneEntryPerIngredient,
  assertUnitChangeable,
  shortageMessage,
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

  test('a waste never takes more than there is; purchases and wastes are of something', ({
    assert,
  }) => {
    const carne = { name: 'Carne', unit: 'g', stockQuantity: 500 }
    const entry = (type: StockMovementType, quantity: number) => () =>
      assertMovement({ type, quantity }, carne)
    assert.equal(refusalOf(entry(StockMovementType.WASTE, 500.001)), 'E_NOT_ENOUGH_STOCK')
    assert.isUndefined(refusalOf(entry(StockMovementType.WASTE, 500)))
    assert.equal(refusalOf(entry(StockMovementType.PURCHASE, 0)), 'E_INVALID_QUANTITY')
    assert.equal(refusalOf(entry(StockMovementType.WASTE, 0)), 'E_INVALID_QUANTITY')
    // Less than three decimals keep: it would record nothing.
    assert.equal(refusalOf(entry(StockMovementType.PURCHASE, 0.0004)), 'E_INVALID_QUANTITY')
    // A count of zero is a count.
    assert.isUndefined(refusalOf(entry(StockMovementType.ADJUSTMENT, 0)))
  })

  test('the unit changes only with no stock, history or recipe', ({ assert }) => {
    const NONE = { recipes: 0, hasHistory: false }
    // Counted down to zero, out of every recipe: the history is still in grams.
    assert.equal(
      refusalOf(() =>
        assertUnitChangeable({ unit: 'g', stockQuantity: 0 }, { ...NONE, hasHistory: true })
      ),
      'E_UNIT_IN_USE'
    )
    assert.isUndefined(refusalOf(() => assertUnitChangeable({ unit: 'g', stockQuantity: 0 }, NONE)))
    assert.equal(
      refusalOf(() => assertUnitChangeable({ unit: 'g', stockQuantity: 0.001 }, NONE)),
      'E_UNIT_IN_USE'
    )
    assert.equal(
      refusalOf(() =>
        assertUnitChangeable({ unit: 'g', stockQuantity: 0 }, { ...NONE, recipes: 2 })
      ),
      'E_UNIT_IN_USE'
    )
  })

  test('a shortage says how many are left, or which items to make fewer of', ({ assert }) => {
    const egg = { name: 'Ovo', stockQuantity: 3 }
    assert.equal(
      shortageMessage(egg, 10, [{ name: 'Pastel de ovo', quantity: 5 }]),
      'Só dá para fazer 1 Pastel de ovo agora (acabando ovo).'
    )
    assert.equal(
      shortageMessage({ ...egg, stockQuantity: 0 }, 2, [{ name: 'Pastel de ovo', quantity: 1 }]),
      'Pastel de ovo acabou agora.'
    )
    assert.equal(
      shortageMessage(egg, 4, [
        { name: 'Pastel de ovo', quantity: 2 },
        { name: 'Pastel misto', quantity: 2 },
      ]),
      'Não temos ovo suficiente para este pedido. Diminua a quantidade de Pastel de ovo, Pastel misto.'
    )
  })
})
