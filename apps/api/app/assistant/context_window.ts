import type { UIMessage } from 'ai'

/**
 * How much of a long conversation the model reads again with each question.
 * Pure: `forModel` calls it; the conversation saved and shown stays whole.
 *
 * A turn is a person's question with the replies after it. The last
 * `KEEP_TURNS` go as they are. Older ones go light: their tool results
 * become a line saying so (the reply's text stays, so Pipo still knows what
 * he said), and their thoughts, photos and provider data stay out. Past
 * `HISTORY_BUDGET` (estimated tokens), the oldest light turns are left out
 * too, with a note on the first one kept. Both cuts move `BLOCK` turns at a
 * time: between moves, the start of what the model reads doesn't change, so
 * the provider's prompt cache keeps working from one question to the next.
 */

export const KEEP_TURNS = 6
export const BLOCK = 4
export const HISTORY_BUDGET = 30_000

export const OMITTED_OUTPUT =
  'Resultado de uma pergunta antiga, fora do que você relê. Chame a ferramenta de novo se precisar dele.'
export const OMITTED_PHOTO = '[foto enviada nesta mensagem]'
export const droppedNote = (count: number) =>
  `[As ${count} primeiras perguntas desta conversa ficaram de fora do que você relê. ` +
  'Se a pessoa falar delas, peça o que precisar de novo.]'

type Part = Record<string, any>

/** A photo counts as about this many tokens (its data URL's length says nothing). */
const PHOTO_TOKENS = 1500

/** Rough tokens of a message: four characters each, photos at a fixed count. */
export function estimateTokens(message: UIMessage) {
  let tokens = 0
  for (const part of message.parts as Part[]) {
    if (part.type === 'file') tokens += PHOTO_TOKENS
    else tokens += Math.ceil(JSON.stringify(part).length / 4)
  }
  return tokens
}

/** The conversation by question: each turn starts at a person's message. */
export function turnsOf(messages: UIMessage[]) {
  const turns: UIMessage[][] = []
  for (const message of messages) {
    if (message.role === 'user' || !turns.length) turns.push([message])
    else turns[turns.length - 1].push(message)
  }
  return turns
}

const isToolPart = (part: Part) =>
  typeof part.type === 'string' && (part.type.startsWith('tool-') || part.type === 'dynamic-tool')

/** A message of an old turn: what was said, without what it was built from. */
export function lighten(message: UIMessage): UIMessage | null {
  const parts: Part[] = []
  for (const part of message.parts as Part[]) {
    if (part.type === 'reasoning' || part.type.startsWith('data-')) continue
    if (part.type === 'file') {
      parts.push({ type: 'text', text: OMITTED_PHOTO })
      continue
    }
    const rest = { ...part }
    delete rest.providerMetadata
    delete rest.callProviderMetadata
    if (isToolPart(rest) && rest.state === 'output-available') rest.output = OMITTED_OUTPUT
    parts.push(rest)
  }
  if (!parts.some((part) => part.type !== 'step-start')) return null
  return { ...message, parts } as UIMessage
}

/** What the model reads of `messages` (already in the model's shape: see `forModel`). */
export function contextWindow(messages: UIMessage[]): UIMessage[] {
  const turns = turnsOf(messages)
  const light =
    turns.length > KEEP_TURNS ? Math.floor((turns.length - KEEP_TURNS) / BLOCK) * BLOCK : 0
  if (!light) return messages

  const old = turns
    .slice(0, light)
    .map((turn) => turn.map(lighten).filter((message): message is UIMessage => message !== null))
  const recent = turns.slice(light)
  const size = (turn: UIMessage[]) =>
    turn.reduce((sum, message) => sum + estimateTokens(message), 0)
  let total = [...old, ...recent].reduce((sum, turn) => sum + size(turn), 0)

  // Whole blocks of the oldest turns out, until it fits (the recent ones always stay).
  let dropped = 0
  while (total > HISTORY_BUDGET && dropped < old.length) {
    for (const turn of old.slice(dropped, dropped + BLOCK)) total -= size(turn)
    dropped = Math.min(dropped + BLOCK, old.length)
  }

  const kept = [...old.slice(dropped), ...recent].flat()
  if (!dropped || !kept.length) return kept
  const [first, ...rest] = kept
  return [
    {
      ...first,
      parts: [{ type: 'text', text: droppedNote(dropped) }, ...first.parts],
    } as UIMessage,
    ...rest,
  ]
}
