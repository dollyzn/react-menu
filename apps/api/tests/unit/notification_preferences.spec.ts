import { test } from '@japa/runner'
import { channelsFor, choicesToKeep, deliveryFor, mutedToKeep } from '#notifications/preferences'

const pushOnly = { defaults: { push: true, email: false } }
const both = { defaults: { push: true, email: true } }

test.group('Notification preferences (rules)', () => {
  test("a type's channels: the person's choice, else the template's default", ({ assert }) => {
    assert.deepEqual(channelsFor(null, 'order.received', pushOnly), { push: true, email: false })
    const saved = { channels: { 'order.received': { email: true } }, mutedStoreIds: [] }
    assert.deepEqual(channelsFor(saved, 'order.received', pushOnly), { push: true, email: true })
    // Another type keeps its defaults.
    assert.deepEqual(channelsFor(saved, 'store.member_added', both), { push: true, email: true })
  })

  test('a muted store sends neither push nor e-mail; a notice without a store still goes', ({
    assert,
  }) => {
    const saved = { channels: {}, mutedStoreIds: ['store-a'] }
    assert.deepEqual(deliveryFor(saved, 'order.received', both, 'store-a'), {
      push: false,
      email: false,
    })
    assert.deepEqual(deliveryFor(saved, 'order.received', both, 'store-b'), {
      push: true,
      email: true,
    })
    assert.deepEqual(deliveryFor(saved, 'system.announcement', both, null), {
      push: true,
      email: true,
    })
  })

  test('only what differs from the defaults is kept, for types the person may receive', ({
    assert,
  }) => {
    const allowed = new Map([
      ['order.received', pushOnly],
      ['store.member_added', both],
    ])
    assert.deepEqual(
      choicesToKeep(
        {
          'order.received': { push: true, email: true },
          'store.member_added': { push: true, email: true },
          // A super users' type, for someone who isn't one.
          'system.job_failed': { push: false, email: false },
        },
        allowed
      ),
      { 'order.received': { email: true } }
    )
  })

  test('muted stores: each once, only the stores the person works in', ({ assert }) => {
    assert.deepEqual(mutedToKeep(['a', 'a', 'x', 'b'], new Set(['a', 'b'])), ['a', 'b'])
  })
})
