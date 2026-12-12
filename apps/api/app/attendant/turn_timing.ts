/**
 * When the attendant answers a burst (ADR 0030): once the customer paused,
 * so "oi" and "quero pastel" a few seconds apart are one answer. A tap on
 * one of our buttons is answered sooner; a customer who keeps writing is
 * answered at most `maxWait` seconds after the first message.
 * Mutable only for the tests, which answer at once.
 */
export const TURN_TIMING = { quiet: 5, tapQuiet: 2, maxWait: 20 }

export type PendingMessage = { type: string; at: Date }

/** Seconds of quiet a message waits for before its turn (the first schedule). */
export function quietFor(type: string, timing = TURN_TIMING) {
  return type === 'button' ? timing.tapQuiet : timing.quiet
}

/** Seconds the turn still waits before answering these messages (0: now). */
export function turnWait(pending: PendingMessage[], now: Date, timing = TURN_TIMING) {
  const first = pending.at(0)
  const last = pending.at(-1)
  if (!first || !last) return 0
  const since = (at: Date) => (now.getTime() - at.getTime()) / 1000
  const wait = Math.min(
    quietFor(last.type, timing) - since(last.at),
    timing.maxWait - since(first.at)
  )
  // Under a quarter of a second isn't worth another round trip through the queue.
  return wait > 0.25 ? Math.ceil(wait) : 0
}
