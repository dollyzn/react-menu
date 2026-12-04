import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { isNewItem, openingMenuAt, popularToday } from '#menu/badges'

test.group('Menu badges', () => {
  test("today's best sellers: the top three, each with at least three units", ({ assert }) => {
    const sold = [
      { itemId: 'carne', units: 9 },
      { itemId: 'queijo', units: 2 },
      { itemId: 'frango', units: 5 },
      { itemId: 'pizza', units: 3 },
      { itemId: 'palmito', units: 4 },
    ]
    assert.deepEqual([...popularToday(sold)], ['carne', 'frango', 'palmito'])
    assert.equal(popularToday([{ itemId: 'carne', units: 2 }]).size, 0)
    assert.equal(popularToday([]).size, 0)
  })

  test('items tied with the third get it too, unless the tie is too wide', ({ assert }) => {
    const tied = (units: number[]) =>
      units.map((count, index) => ({ itemId: `i${index}`, units: count }))
    // Four at 5: all four (never one left out by chance).
    assert.deepEqual([...popularToday(tied([5, 5, 5, 5]))].sort(), ['i0', 'i1', 'i2', 'i3'])
    // 9, then six tied at 4: only the 9 (six more would be no "top").
    assert.deepEqual([...popularToday(tied([9, 4, 4, 4, 4, 4, 4]))], ['i0'])
    // Ties below the third don't matter.
    assert.deepEqual([...popularToday(tied([9, 8, 7, 3, 3]))], ['i0', 'i1', 'i2'])
  })

  test('new for two weeks, never with the opening menu', ({ assert }) => {
    const now = DateTime.fromISO('2026-12-04T15:00:00-03:00')
    const opened = DateTime.fromISO('2026-11-25T10:00:00-03:00')
    // Added a week after the store opened, five days ago.
    assert.isTrue(isNewItem(now.minus({ days: 5 }), opened, now))
    // The opening menu (set up within its first days) is never "Novo".
    assert.isFalse(isNewItem(opened.plus({ days: 1 }), opened, now))
    // Over two weeks old.
    const longOpen = DateTime.fromISO('2026-01-10T10:00:00-03:00')
    assert.isFalse(isNewItem(now.minus({ days: 20 }), longOpen, now))
    assert.isTrue(isNewItem(now.minus({ days: 13 }), longOpen, now))
  })

  test('the opening menu is when half of it existed, not its oldest item', ({ assert }) => {
    const day = (n: number) => DateTime.fromISO('2026-11-01T10:00:00-03:00').plus({ days: n })
    // A test item on day 0, the real menu (four items) on day 5.
    const opened = openingMenuAt([day(0), day(5), day(5), day(5), day(5)])!
    assert.equal(opened.toISODate(), day(5).toISODate())
    // So the real menu isn't "Novo", and an item from day 12 is.
    const now = day(13)
    assert.isFalse(isNewItem(day(5), opened, now))
    assert.isTrue(isNewItem(day(12), opened, now))
    assert.isNull(openingMenuAt([]))
  })
})
