import type { UIMessage } from 'ai'
import type { AssistantMessageMetadata } from '@react-menu/contracts'

/** The next questions under an answer: when to ask for them and what to keep. Pure. */

const MAX_SUGGESTIONS = 3
/** As long as a chip shows. */
const MAX_LENGTH = 90
/** Of the conversation, what the model reads: the last turns, each up to this long. */
const TURNS = 6
const TURN_LENGTH = 1500

/**
 * A follow-up as the panel shows it: without list markers ("1. ", "- ") or
 * quotes around it; a question starting with a number keeps it.
 */
export function cleanSuggestion(text: string) {
  return text
    .trim()
    .replace(/^(?:\d+[.)]|[-•*])\s+/, '')
    .replace(/^["“'”]+|["”'“]+$/g, '')
    .trim()
}

/** The model's list as the panel shows it: cleaned, without the empty and the too long, three. */
export function suggestionsOf(list: string[]) {
  return list
    .map(cleanSuggestion)
    .filter((text) => text.length > 0 && text.length <= MAX_LENGTH)
    .slice(0, MAX_SUGGESTIONS)
}

type Part = { type?: string; state?: string; text?: string }

/** A change of this answer waits for approval: the card is the next step. */
export const waitsForApproval = (message: UIMessage) =>
  (message.parts as Part[]).some(
    (part) => part.type?.startsWith('tool-') && part.state === 'approval-requested'
  )

/** The suggestions already asked for this answer (kept in its metadata), or null. */
export function keptSuggestions(message: UIMessage) {
  const kept = (message.metadata as AssistantMessageMetadata | undefined)?.suggestions
  return Array.isArray(kept) ? kept : null
}

/** The last turns as plain text: what was asked, which tools ran, what was said. */
export function suggestionsTranscript(messages: UIMessage[]) {
  return messages
    .slice(-TURNS)
    .map((message) => {
      const text = (message.parts as Part[])
        .map((part) => {
          if (part.type === 'text') return part.text
          return part.type?.startsWith('tool-') ? `[ferramenta ${part.type.slice(5)}]` : ''
        })
        .filter(Boolean)
        .join(' ')
        .slice(0, TURN_LENGTH)
      return `${message.role === 'user' ? 'Pessoa' : 'Assistente'}: ${text}`
    })
    .join('\n\n')
}
