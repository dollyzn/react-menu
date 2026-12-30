import type { ModelMessage } from 'ai'

/** What the history says where a message's words were taken back (a photo's caption). */
const TAKEN_BACK = '[mensagem sem texto]'

/**
 * The history with a message the customer edited or deleted as it reads now,
 * so the next turn doesn't go by words they took back: whole lines only, the
 * last one that said `before`, or an earlier one past the `later` messages
 * that said the same since. The same array when it isn't there. Pure.
 */
export function correctHistory(
  messages: ModelMessage[],
  before: string | null,
  after: string | null,
  later = 0
) {
  const said = before?.trim()
  if (!said) return messages
  let skip = later
  for (let index = messages.length - 1; index >= 0; index--) {
    const { role, content } = messages[index]
    if (role !== 'user' || typeof content !== 'string') continue
    // The customer's words come after the turn's context, a message per line.
    const lines = `${content}\n`
    let at = lines.lastIndexOf(`\n${said}\n`)
    while (at >= 0 && skip > 0) {
      skip--
      at = at > 0 ? lines.lastIndexOf(`\n${said}\n`, at - 1) : -1
    }
    if (at < 0) continue
    const start = at + 1
    const now = after?.trim() || TAKEN_BACK
    return messages.with(index, {
      role,
      content: content.slice(0, start) + now + content.slice(start + said.length),
    })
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
