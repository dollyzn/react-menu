import type { ModelMessage } from 'ai'

/**
 * The history with a message the customer edited or deleted as it reads now
 * (the last one that said it, whole lines only), so the next turn doesn't go
 * by words they took back. The same array when it isn't there. Pure.
 */
export function correctHistory(messages: ModelMessage[], before: string, after: string) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const { role, content } = messages[index]
    if (role !== 'user' || typeof content !== 'string') continue
    // The customer's words come after the turn's context, a message per line.
    const at = `${content}\n`.lastIndexOf(`\n${before}\n`)
    if (at < 0) continue
    const corrected = content.slice(0, at + 1) + after + content.slice(at + 1 + before.length)
    return messages.with(index, { role, content: corrected })
  }
  return messages
}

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
