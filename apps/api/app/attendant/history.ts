import type { ModelMessage } from 'ai'

/** The AI's history kept between turns (messages). */
export const HISTORY_MESSAGES = 30

/**
 * Keeps the last messages of the attendant's AI (ADR 0030), starting at a
 * customer's message: never at a tool result without its call, which the
 * providers refuse. Pure; `tests/unit/whatsapp_attendant_rules.spec.ts`.
 */
export function trimHistory(messages: ModelMessage[], max = HISTORY_MESSAGES) {
  if (messages.length <= max) return messages
  let start = messages.length - max
  while (start < messages.length && messages[start].role !== 'user') start++
  return messages.slice(start)
}
