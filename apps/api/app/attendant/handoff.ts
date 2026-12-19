import { DateTime } from 'luxon'

/** A person has a conversation this long after the bot hands it over (or a person answers). */
export const HUMAN_HOURS = 12
/** Free replies are allowed until this long after the customer's last message (Meta's window). */
const WINDOW_HOURS = 24
/** The team needs at least this long after the opening to answer inside the window. */
const ANSWER_MARGIN_HOURS = 1

/**
 * How long the bot steps aside when a customer asks for a person (ADR 0030),
 * pure. Open: 12 hours. Closed, with the opening inside the customer's
 * 24-hour window (and an hour to answer): from the opening, capped at the
 * window's end, so the reply may promise someone then (`atOpening`).
 * Otherwise (the opening unknown, or past the window, when the team could
 * no longer write) 12 hours, and the reply asks the customer to write again
 * once the store opens.
 */
export function handOverUntil(input: {
  now: DateTime
  /** The customer's last message: the window runs from it. */
  lastInboundAt: DateTime
  isOpen: boolean
  opensAt: DateTime | null
}): { until: DateTime; atOpening: boolean } {
  const usual = input.now.plus({ hours: HUMAN_HOURS })
  const windowEnd = input.lastInboundAt.plus({ hours: WINDOW_HOURS })
  const opens = input.opensAt
  if (
    input.isOpen ||
    !opens ||
    opens <= input.now ||
    opens > windowEnd.minus({ hours: ANSWER_MARGIN_HOURS })
  ) {
    return { until: usual, atOpening: false }
  }
  const fromOpening = DateTime.min(opens.plus({ hours: HUMAN_HOURS }), windowEnd)
  return { until: DateTime.max(usual, fromOpening), atOpening: true }
}

/** A person takes a conversation for 12 hours, never shortening a longer pause already set. */
export function takeOverUntil(now: DateTime, current: DateTime | null) {
  const usual = now.plus({ hours: HUMAN_HOURS })
  return current && current > usual ? current : usual
}
