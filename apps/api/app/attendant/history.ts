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

/** Longest piece of a message quoted in a correction. */
const QUOTED = 300

/**
 * What the AI is told, with the customer's next words, about a message they
 * edited or deleted after it may have read it. Its history stays as it was:
 * finding the old words there would mix up messages that say the same. Pure.
 */
export function correctionNote(before: string, after: string | null, deleted: boolean) {
  const quote = (text: string) => `"${text.replace(/\s+/g, ' ').trim().slice(0, QUOTED)}"`
  if (deleted) return `[O cliente apagou a mensagem ${quote(before)}: desconsidere.]`
  return after?.trim()
    ? `[O cliente corrigiu a mensagem ${quote(before)} para ${quote(after)}.]`
    : `[O cliente tirou o texto ${quote(before)} de uma foto: desconsidere.]`
}
