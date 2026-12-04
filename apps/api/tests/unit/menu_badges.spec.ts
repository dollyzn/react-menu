import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { isNewItem, popularToday } from '#menu/badges'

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
})
