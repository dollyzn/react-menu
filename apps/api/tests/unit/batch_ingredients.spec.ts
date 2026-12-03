import { test } from '@japa/runner'
import IngredientUnit from '#enums/ingredient_unit'
import { batchIngredients, type RecipeRow } from '#kitchen/batch_ingredients'

const row = (
  name: string,
  quantity: string,
  unit: IngredientUnit = IngredientUnit.GRAM
): RecipeRow => ({
  name,
  unit,
  icon: null,
  icon_color: null,
  icon_label: null,
  quantity,
})

test.group('Batch ingredients', () => {
  test("multiplies the recipe by the batch and sums the item's and add-ons' rows", ({ assert }) => {
    // A pastel de carne (100 g of meat, 1 dough) with an extra meat filling (50 g).
    const ingredients = batchIngredients(
      [row('Carne moída', '100'), row('Massa', '1', IngredientUnit.UNIT), row('Carne moída', '50')],
      3
    )
    assert.deepEqual(
      ingredients.map(({ name, unit, quantity }) => ({ name, unit, quantity })),
      [
        { name: 'Carne moída', unit: IngredientUnit.GRAM, quantity: 450 },
        { name: 'Massa', unit: IngredientUnit.UNIT, quantity: 3 },
      ]
    )
  })

  test('keeps three decimals and gives each ingredient its badge', ({ assert }) => {
    const [queijo] = batchIngredients(
      [{ ...row('Queijo', '0.0333', IngredientUnit.KILOGRAM), icon: '🧀' }],
      3
    )
    assert.equal(queijo.quantity, 0.1)
    assert.equal(queijo.badge.emoji, '🧀')
  })
})
