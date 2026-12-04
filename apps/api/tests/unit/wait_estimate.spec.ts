import { test } from '@japa/runner'
import { estimateWait, kitchenPace, MIN_SAMPLES } from '#kitchen/wait_estimate'

const minute = 60_000

/** Taps `gap` minutes apart, `units` each. */
const taps = (count: number, gap: number, units = 1, from = 0) =>
  Array.from({ length: count }, (_, index) => ({ at: from + index * gap * minute, units }))

test.group('Kitchen wait estimate', () => {
  test('the pace is the median busy gap per pastry, once there are enough', ({ assert }) => {
    // Not enough history yet.
    assert.isNull(kitchenPace(taps(MIN_SAMPLES, 2)))
    // One pastry every 2 minutes.
    assert.equal(kitchenPace(taps(MIN_SAMPLES + 1, 2)), 2)
    // "Fiz todos" of 4 after 6 minutes: 1.5 per pastry.
    assert.equal(kitchenPace(taps(MIN_SAMPLES + 1, 6, 4)), 1.5)
    // A kitchen that only batches: six every 12 minutes is busy, at 2 each.
    assert.equal(kitchenPace(taps(MIN_SAMPLES + 1, 12, 6)), 2)
  })

  test('quiet gaps and odd taps do not count', ({ assert }) => {
    const busy = taps(MIN_SAMPLES + 1, 2)
    // A lunch rush, then the afternoon's first order an hour later: still 2.
    const later = taps(MIN_SAMPLES + 1, 2, 1, busy.at(-1)!.at + 60 * minute)
    assert.equal(kitchenPace([...busy, ...later]), 2)
    // One pastry 12 minutes after the last: a quiet spell, not a sample.
    const quiet = [...busy, { at: busy.at(-1)!.at + 12 * minute, units: 1 }]
    assert.equal(kitchenPace(quiet), 2)
    assert.isNull(kitchenPace(taps(MIN_SAMPLES + 1, 12)))
    // A stray slow gap is outvoted by the median.
    assert.equal(kitchenPace([...busy, { at: busy.at(-1)!.at + 5 * minute, units: 1 }]), 2)
    // Three pastries made, then "Fiz 1" on each of their batches seconds apart:
    // one burst of three, not a 3-minute pastry and two instant ones.
    const rounds = taps(MIN_SAMPLES + 1, 3).flatMap((tap) =>
      [0, 3, 6].map((seconds) => ({ at: tap.at + seconds * 1000, units: 1 }))
    )
    assert.closeTo(kitchenPace(rounds)!, 1, 0.05)
    // Out of order in, sorted inside.
    assert.equal(kitchenPace([...busy].reverse()), 2)
  })

  test('the wait: pastries ahead and its own at the pace, plus frying', ({ assert }) => {
    // 5 ahead + 1 of its own at 1.5 min, plus 5 of frying.
    assert.deepEqual(estimateWait({ units: 6, pace: 1.5, fryMinutes: 5, fixedMinutes: 20 }), {
      minutes: 14,
      live: true,
    })
    // No pace yet: the store's fixed estimate.
    assert.deepEqual(estimateWait({ units: 6, pace: null, fryMinutes: 5, fixedMinutes: 20 }), {
      minutes: 20,
      live: false,
    })
    // Drinks only: nothing to wait for.
    assert.equal(estimateWait({ units: 0, pace: 1.5, fryMinutes: 5, fixedMinutes: 20 }).minutes, 0)
    // Never past four hours.
    assert.equal(
      estimateWait({ units: 500, pace: 2, fryMinutes: 5, fixedMinutes: 20 }).minutes,
      240
    )
  })
})
