import { test } from '@japa/runner'
import {
  linesTotal,
  priceLine,
  stockLines,
  type PricingAddon,
  type PricingGroup,
  type PricingItem,
  type Unavailable,
} from '#orders/pricing'

const none: Unavailable = { items: new Set(), addons: new Set() }

const addon = (id: string, price: number, extra: Partial<PricingAddon> = {}): PricingAddon => ({
  id,
  name: id,
  price,
  isAvailable: true,
  $extras: {},
  ...extra,
})

/** An option as a group loads it: its price in the group rides on the pivot. */
const option = (base: PricingAddon, groupPrice: number | null = null): PricingAddon => ({
  ...base,
  $extras: { pivot_price: groupPrice },
})

const group = (id: string, options: PricingAddon[], extra: Partial<PricingGroup> = {}) =>
  ({
    id,
    name: id,
    minChoices: 0,
    maxChoices: 1,
    allowRepeat: false,
    pickPrices: null,
    replacesInName: null,
    appendsToName: false,
    options,
    ...extra,
  }) as PricingGroup

const item = (extra: Partial<PricingItem> = {}): PricingItem => ({
  id: 'pastel',
  name: 'Pastel de Queijo',
  price: 10,
  isAvailable: true,
  categoryId: 1,
  addons: [],
  optionGroups: [],
  ...extra,
})

test.group('Order pricing', () => {
  test('prices the item times the quantity, with free add-ons', ({ assert }) => {
    const line = priceLine(
      item({ addons: [addon('catupiry', 2.5)] }),
      { itemId: 'pastel', quantity: 3, addonIds: ['catupiry'], notes: '  sem cebola ' },
      none
    )
    assert.equal(line.total, 37.5)
    assert.deepEqual(line.addons, [
      { id: 'catupiry', name: 'catupiry', price: 2.5, groupName: null, inName: false },
    ])
    assert.equal(line.notes, 'sem cebola')
  })

  test('a choice takes the group price, else the add-on own price', ({ assert }) => {
    const carne = addon('Carne', 6)
    const frango = addon('Frango', 5)
    const recheio = group('Recheio extra', [option(carne, 3), option(frango)], { maxChoices: 2 })
    const line = priceLine(
      item({ optionGroups: [recheio] }),
      {
        itemId: 'pastel',
        quantity: 1,
        choices: [
          { groupId: 'Recheio extra', addonId: 'Frango' },
          { groupId: 'Recheio extra', addonId: 'Carne' },
        ],
      },
      none
    )
    // Saved in the group's order, not the order picked.
    assert.deepEqual(
      line.addons.map((picked) => [picked.name, picked.price, picked.groupName]),
      [
        ['Carne', 3, 'Recheio extra'],
        ['Frango', 5, 'Recheio extra'],
      ]
    )
    assert.equal(line.total, 18)
  })

  test('pick prices follow the order chosen, whichever option', ({ assert }) => {
    const sabores = group('Sabores', [option(addon('A', 9)), option(addon('B', 9))], {
      maxChoices: 3,
      allowRepeat: true,
      pickPrices: [3, 5],
    })
    const line = priceLine(
      item({ price: 0, optionGroups: [sabores] }),
      {
        itemId: 'pastel',
        quantity: 1,
        choices: [
          { groupId: 'Sabores', addonId: 'B' },
          { groupId: 'Sabores', addonId: 'A' },
          { groupId: 'Sabores', addonId: 'B' },
        ],
      },
      none
    )
    // 1st R$ 3, the rest R$ 5; repeats are kept.
    assert.equal(line.addons.length, 3)
    assert.equal(line.total, 13)
  })

  test('enforces each group minimum and maximum', ({ assert }) => {
    const queijo = group('Escolha o queijo', [option(addon('Mussarela', 0))], { minChoices: 1 })
    assert.throws(
      () => priceLine(item({ optionGroups: [queijo] }), { itemId: 'pastel', quantity: 1 }, none),
      'Pastel de Queijo: escolha 1 em "Escolha o queijo".'
    )
  })

  test('a legacy addonId goes to the first group offering it', ({ assert }) => {
    const mussarela = addon('Mussarela', 1)
    const queijo = group('Escolha o queijo', [option(mussarela, 0)], {
      minChoices: 1,
      replacesInName: 'Queijo',
    })
    const line = priceLine(
      item({ optionGroups: [queijo] }),
      { itemId: 'pastel', quantity: 1, addonIds: ['Mussarela'] },
      none
    )
    assert.equal(line.addons[0].groupName, 'Escolha o queijo')
    assert.equal(line.addons[0].price, 0)
    assert.equal(line.displayName, 'Pastel de Mussarela')
  })

  test('picks are saved by group, then option, however big a group is', ({ assert }) => {
    // 120 options: the 105th of the first group must still come before the second group's.
    const many = Array.from({ length: 120 }, (_, index) => option(addon(`S${index}`, 0)))
    const first = group('Sabores', many, { maxChoices: 1 })
    const second = group('Molho', [option(addon('Alho', 0))], { maxChoices: 1 })
    const line = priceLine(
      item({ optionGroups: [first, second] }),
      {
        itemId: 'pastel',
        quantity: 1,
        choices: [
          { groupId: 'Molho', addonId: 'Alho' },
          { groupId: 'Sabores', addonId: 'S105' },
        ],
      },
      none
    )
    assert.deepEqual(
      line.addons.map((picked) => picked.name),
      ['S105', 'Alho']
    )
  })

  test('refuses what the menu no longer offers', ({ assert }) => {
    assert.throws(
      () => priceLine(undefined, { itemId: 'gone', quantity: 1 }, none),
      'Um dos itens não existe mais no cardápio.'
    )
    assert.throws(
      () =>
        priceLine(
          item(),
          { itemId: 'pastel', quantity: 1 },
          { ...none, items: new Set(['pastel']) }
        ),
      'Pastel de Queijo está indisponível no momento.'
    )
    assert.throws(
      () =>
        priceLine(
          item({ addons: [addon('catupiry', 2, { isAvailable: false })] }),
          { itemId: 'pastel', quantity: 1, addonIds: ['catupiry'] },
          none
        ),
      'catupiry está indisponível no momento.'
    )
    assert.throws(
      () => priceLine(item(), { itemId: 'pastel', quantity: 1, addonIds: ['nope'] }, none),
      'Adicional inválido para Pastel de Queijo.'
    )
  })

  test('refuses quantities outside 1 to 50', ({ assert }) => {
    for (const quantity of [0, 51, 1.5]) {
      assert.throws(
        () => priceLine(item(), { itemId: 'pastel', quantity }, none),
        'Quantidade inválida para Pastel de Queijo.'
      )
    }
  })

  test('totals to the cent and lists the stock to check', ({ assert }) => {
    const lines = [
      priceLine(item({ price: 0.1 }), { itemId: 'pastel', quantity: 3 }, none),
      priceLine(item({ price: 0.2 }), { itemId: 'pastel', quantity: 1 }, none),
    ]
    assert.equal(linesTotal(lines), 0.5)
    assert.deepEqual(stockLines(lines)[0], {
      itemId: 'pastel',
      addonIds: [],
      quantity: 3,
      name: 'Pastel de Queijo',
    })
  })
})
