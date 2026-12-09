import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import type Category from '#models/category'
import type Item from '#models/item'
import { presentCategories, presentItem, type MenuContext, type StockLeft } from '#menu/present'

const now = DateTime.fromISO('2026-12-09T12:00:00')
const noStock = (): StockLeft => ({ items: new Map(), addons: new Map() })
const context = (overrides: Partial<MenuContext> = {}): MenuContext => ({
  left: noStock(),
  popular: new Set(),
  openedAt: null,
  now,
  ...overrides,
})

const addon = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  name: id,
  description: null,
  price: 3,
  photoUrl: null,
  photoBlur: null,
  isAvailable: true,
  $extras: {},
  ...overrides,
})

const item = (id: string, overrides: Record<string, unknown> = {}) =>
  ({
    id,
    name: id,
    description: null,
    price: 10,
    photoUrl: null,
    photoBlur: null,
    isAvailable: true,
    createdAt: now.minus({ days: 30 }),
    addons: [],
    optionGroups: [],
    ...overrides,
  }) as unknown as Item

const group = (options: ReturnType<typeof addon>[], minChoices = 1) => ({
  id: 'queijo',
  name: 'Escolha o queijo',
  minChoices,
  maxChoices: 1,
  allowRepeat: false,
  pickPrices: null,
  options,
})

test.group('Public menu: presenting items', () => {
  test('an item or add-on out of stock is not on sale; no recipe means no limit', ({ assert }) => {
    const left: StockLeft = {
      items: new Map([['carne', 0]]),
      addons: new Map([
        ['catupiry', 0],
        ['cheddar', 4],
      ]),
    }
    const carne = presentItem(
      item('carne', { addons: [addon('catupiry'), addon('cheddar'), addon('oregano')] }),
      context({ left })
    )
    assert.isFalse(carne.isAvailable)
    assert.equal(carne.stockLeft, 0)
    assert.deepEqual(
      carne.addons.map(({ id, isAvailable, stockLeft }) => ({ id, isAvailable, stockLeft })),
      [
        { id: 'catupiry', isAvailable: false, stockLeft: 0 },
        { id: 'cheddar', isAvailable: true, stockLeft: 4 },
        { id: 'oregano', isAvailable: true, stockLeft: null },
      ]
    )
    assert.isTrue(presentItem(item('queijo'), context({ left })).isAvailable)
    assert.isFalse(presentItem(item('off', { isAvailable: false }), context()).isAvailable)
  })

  test('a required group without enough options left makes the item unorderable', ({ assert }) => {
    const options = [addon('mussarela'), addon('prato', { isAvailable: false })]
    assert.isTrue(presentItem(item('a', { optionGroups: [group(options)] }), context()).isAvailable)
    const soldOut = [
      addon('mussarela', { isAvailable: false }),
      addon('prato', { isAvailable: false }),
    ]
    assert.isFalse(
      presentItem(item('b', { optionGroups: [group(soldOut)] }), context()).isAvailable
    )
    // An optional group never blocks it.
    assert.isTrue(
      presentItem(item('c', { optionGroups: [group(soldOut, 0)] }), context()).isAvailable
    )
  })

  test("an option costs the group's price, or the add-on's own when the group sets none", ({
    assert,
  }) => {
    const options = [addon('mussarela', { $extras: { pivot_price: '0.00' } }), addon('prato')]
    const [presented] = presentItem(
      item('a', { optionGroups: [group(options)] }),
      context()
    ).optionGroups
    assert.deepEqual(
      presented.options.map((option) => option.price),
      [0, 3]
    )
  })

  test('badges: popular today and new since the menu opened', ({ assert }) => {
    const openedAt = now.minus({ days: 60 })
    const presented = presentItem(
      item('frango', { createdAt: now.minus({ days: 2 }) }),
      context({ popular: new Set(['frango']), openedAt })
    )
    assert.isTrue(presented.popularToday)
    assert.isTrue(presented.isNew)
    assert.isFalse(presentItem(item('frango'), context({ openedAt })).isNew)
    assert.isFalse(presentItem(item('frango'), context()).isNew, 'no menu yet, nothing is new')
  })

  test('categories keep only the included items, and empty ones go', ({ assert }) => {
    const categories = [
      {
        id: 'salgados',
        name: 'Salgados',
        description: null,
        items: [item('carne'), item('queijo')],
      },
      { id: 'bebidas', name: 'Bebidas', description: null, items: [item('suco')] },
    ] as unknown as Category[]
    const presented = presentCategories(
      categories,
      context({ include: (candidate) => candidate.id !== 'suco' && candidate.id !== 'queijo' })
    )
    assert.deepEqual(
      presented.map((category) => [category.id, category.items.map((entry) => entry.id)]),
      [['salgados', ['carne']]]
    )
  })
})
