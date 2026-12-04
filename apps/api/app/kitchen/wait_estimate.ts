/**
 * "Pronto em ~12 min agora": the wait from the kitchen's real queue and
 * pace instead of a fixed number (pure; `WaitTimeService` loads the data).
 *
 * The pace is learned from the kitchen's own taps ("Fiz 1", "Fiz todos",
 * `kitchen_events`): the time since the previous tap over the pastries this
 * one marked, while the kitchen is busy (taps close together). The kitchen
 * marks a pastry done before frying it, so the store's `fryMinutes` is added
 * to every estimate. Until there is enough history, the store's fixed
 * `pickupEtaMinutes` is used (and the estimate says it isn't live).
 */

/** How far back the pace is learned from. */
export const PACE_DAYS = 7
/** Taps further apart than this are a quiet kitchen, not its pace. */
export const BUSY_GAP_MINUTES = 10
/** Samples needed before the pace is trusted. */
export const MIN_SAMPLES = 10
/** A pace outside this (minutes per pastry) is a mistake, not the kitchen. */
export const PACE_BOUNDS = { min: 0.2, max: 10 }
/** No estimate goes past this. */
export const MAX_WAIT_MINUTES = 240

/** Minutes per pastry, the median of the busy gaps; null until there are enough. */
export function kitchenPace(events: { at: number; units: number }[]): number | null {
  const sorted = [...events].sort((a, b) => a.at - b.at)
  const samples: number[] = []
  for (let index = 1; index < sorted.length; index++) {
    const gap = (sorted[index].at - sorted[index - 1].at) / 60_000
    if (gap > BUSY_GAP_MINUTES || sorted[index].units <= 0) continue
    samples.push(gap / sorted[index].units)
  }
  if (samples.length < MIN_SAMPLES) return null
  samples.sort((a, b) => a - b)
  const middle = Math.floor(samples.length / 2)
  const median = samples.length % 2 ? samples[middle] : (samples[middle - 1] + samples[middle]) / 2
  return Math.min(PACE_BOUNDS.max, Math.max(PACE_BOUNDS.min, median))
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
