/**
 * "Pronto em ~12 min agora": the wait from the kitchen's real queue and
 * pace instead of a fixed number (pure; `WaitTimeService` loads the data).
 *
 * The pace is learned from the kitchen's own taps ("Fiz 1", "Fiz todos",
 * `kitchen_events`): the time since the previous tap over the pastries this
 * one marked, while the kitchen is busy (judged per pastry: "Fiz todos" of
 * six after 12 minutes is busy, one pastry after 12 minutes is not). The kitchen
 * marks a pastry done before frying it, so the store's `fryMinutes` is added
 * to every estimate. Until there is enough history, the store's fixed
 * `pickupEtaMinutes` is used (and the estimate says it isn't live).
 */

/** How far back the pace is learned from. */
export const PACE_DAYS = 7
/** A sample slower than this per pastry is a quiet spell before the tap, not the pace. */
export const MAX_MINUTES_PER_PASTRY = 6
/** Taps further apart than this are a quiet kitchen, whatever they marked. */
export const QUIET_GAP_MINUTES = 45
/** Samples needed before the pace is trusted. */
export const MIN_SAMPLES = 10
/** Taps this close together are one: a cook marking several batches in a row, or a double tap. */
export const BURST_SECONDS = 20
/** The pace never reads faster than this per pastry. */
export const MIN_MINUTES_PER_PASTRY = 0.2
/** No estimate goes past this. */
export const MAX_WAIT_MINUTES = 240

/**
 * Minutes per pastry, the median of the busy gaps; null until there are
 * enough. Taps seconds apart are one burst (their pastries were made in the
 * gap before the first): read one by one, the first would carry the whole
 * gap and the rest none.
 */
export function kitchenPace(events: { at: number; units: number }[]): number | null {
  const bursts: { start: number; end: number; units: number }[] = []
  for (const tap of [...events].sort((a, b) => a.at - b.at)) {
    const last = bursts.at(-1)
    if (last && tap.at - last.end <= BURST_SECONDS * 1000) {
      last.units += tap.units
      last.end = tap.at
    } else {
      bursts.push({ start: tap.at, end: tap.at, units: tap.units })
    }
  }
  const samples: number[] = []
  for (let index = 1; index < bursts.length; index++) {
    const gap = (bursts[index].start - bursts[index - 1].end) / 60_000
    if (gap > QUIET_GAP_MINUTES || bursts[index].units <= 0) continue
    const perPastry = gap / bursts[index].units
    if (perPastry <= MAX_MINUTES_PER_PASTRY) samples.push(perPastry)
  }
  if (samples.length < MIN_SAMPLES) return null
  samples.sort((a, b) => a - b)
  const middle = Math.floor(samples.length / 2)
  const median = samples.length % 2 ? samples[middle] : (samples[middle - 1] + samples[middle]) / 2
  return Math.max(MIN_MINUTES_PER_PASTRY, median)
}

export type WaitEstimate = {
  minutes: number
  /** From the queue and the learned pace; false: the store's fixed estimate. */
  live: boolean
}

/**
 * The wait for `units` pastries to come out (those ahead in the queue plus
 * the order's own), fried. Nothing to make (drinks only): no wait.
 */
export function estimateWait(input: {
  units: number
  pace: number | null
  fryMinutes: number
  fixedMinutes: number
}): WaitEstimate {
  if (input.pace === null) return { minutes: input.fixedMinutes, live: false }
  if (input.units <= 0) return { minutes: 0, live: true }
  const minutes = Math.ceil(input.units * input.pace + input.fryMinutes)
  return { minutes: Math.min(MAX_WAIT_MINUTES, Math.max(1, minutes)), live: true }
}

/** "fica pronto em cerca de 12 minutos" (the WhatsApp notice); nothing to make: "já pode ser retirado". */
export function waitPhrase(wait: WaitEstimate | null) {
  if (!wait || wait.minutes === 0) return 'já pode ser retirado'
  return `fica pronto em cerca de ${wait.minutes} ${wait.minutes === 1 ? 'minuto' : 'minutos'}`
}
