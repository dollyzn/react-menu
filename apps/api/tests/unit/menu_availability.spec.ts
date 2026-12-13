import { test } from '@japa/runner'
import { groupFillable, missingIngredients, soldOutReasons } from '#menu/availability'

const flavor = (name: string, stockLeft: number | null, isAvailable = true) => ({
  name,
  isAvailable,
  stockLeft,
})

test.group('Menu availability', () => {
  test('without repeats each pick is another option on sale', ({ assert }) => {
    const group = { minChoices: 2, allowRepeat: false }
    assert.isTrue(groupFillable({ ...group, options: [flavor('A', null), flavor('B', 3)] }))
    assert.isFalse(groupFillable({ ...group, options: [flavor('A', null), flavor('B', 0)] }))
    assert.isFalse(groupFillable({ ...group, options: [flavor('A', null), flavor('B', 5, false)] }))
  })

  test('with repeats one option fills several picks as far as its stock goes', ({ assert }) => {
    const group = { minChoices: 4, allowRepeat: true }
    assert.isTrue(
      groupFillable({ ...group, options: [flavor('Queijo', null), flavor('Carne', 0)] })
    )
    assert.isTrue(groupFillable({ ...group, options: [flavor('Queijo', 3), flavor('Carne', 1)] }))
    assert.isFalse(groupFillable({ ...group, options: [flavor('Queijo', 3), flavor('Carne', 0)] }))
  })

  test('says why an item is sold out', ({ assert }) => {
    assert.deepEqual(soldOutReasons({ isAvailable: true, stockLeft: null, groups: [] }), [])
    assert.deepEqual(soldOutReasons({ isAvailable: false, stockLeft: 0, groups: [] }), [
      { kind: 'paused' },
      { kind: 'stock' },
    ])
    const minis = {
      id: 'minis2',
      name: 'Escolha 2 sabores',
      minChoices: 2,
      allowRepeat: false,
      options: [flavor('Escarola', 0), flavor('Carne', 0), flavor('Frango', 10, false)],
    }
    assert.deepEqual(soldOutReasons({ isAvailable: true, stockLeft: null, groups: [minis] }), [
      {
        kind: 'group',
        groupId: 'minis2',
        group: 'Escolha 2 sabores',
        minChoices: 2,
        onSale: 0,
        blocked: [
          { name: 'Escarola', why: 'stock' },
          { name: 'Carne', why: 'stock' },
          { name: 'Frango', why: 'paused' },
        ],
      },
    ])
  })

  test('an ingredient every option uses comes once, naming them all', ({ assert }) => {
    const ingredients = new Map([
      [1, { name: 'Massa de mini pastel', unit: 'un' as const, stockQuantity: 2 }],
      [2, { name: 'Carne moída', unit: 'g' as const, stockQuantity: 5000 }],
      [3, { name: 'Escarola', unit: 'g' as const, stockQuantity: 10 }],
    ])
    const missing = missingIngredients(
      [
        {
          name: 'Carne',
          recipe: [
            { ingredientId: 1, quantity: 4 },
            { ingredientId: 2, quantity: 80 },
          ],
        },
        {
          name: 'Escarola',
          recipe: [
            { ingredientId: 1, quantity: 4 },
            { ingredientId: 3, quantity: 80 },
          ],
        },
      ],
      ingredients
    )
    assert.deepEqual(missing, [
      {
        name: 'Massa de mini pastel',
        unit: 'un',
        stock: 2,
        perUnit: 4,
        usedBy: ['Carne', 'Escarola'],
      },
      { name: 'Escarola', unit: 'g', stock: 10, perUnit: 80, usedBy: ['Escarola'] },
    ])
  })
})
