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

/** The old words only say which message it was; the new ones go whole. */
const QUOTED_BEFORE = 300
const QUOTED_AFTER = 4096

/**
 * What the AI is told, with the customer's next words, about a message they
 * edited or deleted after it read it; null when there are no words to tell.
 * Its history stays as it was: finding the old words there would mix up
 * messages that say the same. Pure.
 */
export function correctionNote(before: string | null, after: string | null, deleted: boolean) {
  const words = (text: string | null) => text?.replace(/\s+/g, ' ').trim() ?? ''
  const was = words(before).slice(0, QUOTED_BEFORE)
  const is = deleted ? '' : words(after).slice(0, QUOTED_AFTER)
  if (!was && !is) return null
  if (!was) return `[O cliente escreveu numa foto que já tinha enviado: "${is}".]`
  if (deleted) return `[O cliente apagou a mensagem "${was}": desconsidere.]`
  return is
    ? `[O cliente corrigiu a mensagem "${was}" para "${is}".]`
    : `[O cliente tirou o texto "${was}" de uma foto: desconsidere.]`
}
