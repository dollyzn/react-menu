import type { UIMessage } from 'ai'
import { type DateTime } from 'luxon'
import type {
  AssistantEffort,
  AssistantFeedbackSnapshot,
  AssistantMessageMetadata,
} from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import AssistantFeedbackRating from '#enums/assistant_feedback_rating'
import type AssistantFeedbackReason from '#enums/assistant_feedback_reason'

/**
 * 👍/👎 on Pipo's answers: which message can be rated, what of it is kept
 * (the snapshot) and for how long. Pure (no database): the feedback service
 * loads the conversation and saves.
 */

/** Days the question and the answer are kept with a rating; the rating itself stays. */
export const FEEDBACK_RETENTION_DAYS = 180

/** A tool's output bigger than this (JSON characters) isn't kept in the snapshot. */
export const MAX_KEPT_OUTPUT = 50_000

type Part = Record<string, any>

/** The answer being rated: an assistant message of the conversation. */
export function ratedAnswer(messages: UIMessage[], messageId: string) {
  const index = messages.findIndex((message) => message.id === messageId)
  // Still streaming (saved at the end) or replaced by "Gerar de novo".
  if (index === -1) throw new AppException('Resposta não encontrada.', 404, 'E_NOT_FOUND')
  if (messages[index].role !== 'assistant') {
    throw new AppException('Só as respostas do Pipo são avaliadas.', 422, 'E_NOT_AN_ANSWER')
  }
  return index
}

/**
 * A 👍 has no reasons; a 👎's reasons once each. The comment, trimmed,
 * or null.
 */
export function feedbackChoice(
  rating: AssistantFeedbackRating,
  reasons: AssistantFeedbackReason[] = [],
  comment: string | null = null
) {
  const text = comment?.trim() || null
  return {
    rating,
    reasons: rating === AssistantFeedbackRating.UP ? [] : [...new Set(reasons)],
    comment: text,
  }
}

/** A part as it is kept: no provider data, no file contents, no huge outputs. */
function keptPart(part: Part): Part {
  const { providerMetadata, callProviderMetadata, ...rest } = part
  if (rest.type === 'file') {
    const { url, ...file } = rest
    return { ...file, omitted: true }
  }
  // The approval card's comparison state is the server's, not what was shown.
  if (rest.type === 'data-approval' && rest.data && typeof rest.data === 'object') {
    const { state, ...data } = rest.data
    return { ...rest, data }
  }
  if (rest.type?.startsWith('tool-') && rest.output !== undefined) {
    if (JSON.stringify(rest.output).length > MAX_KEPT_OUTPUT) {
      const { output, ...call } = rest
      return {
        ...call,
        state: 'output-error',
        errorText: 'Resultado grande demais para guardar com a avaliação.',
      }
    }
  }
  return rest
}

/** The text of a person's message (the context block is in its metadata, not here). */
function textOf(message: UIMessage) {
  const text = (message.parts as Part[])
    .filter((part) => part.type === 'text')
    .map((part) => String(part.text))
    .join('\n')
    .trim()
  return text || null
}

/**
 * The question and the answer as the person saw them: the person's message
 * before the answer (text only: photos aren't kept) and the answer's parts.
 */
export function feedbackSnapshot(messages: UIMessage[], index: number): AssistantFeedbackSnapshot {
  const answer = messages[index]
  const question = messages
    .slice(0, index)
    .reverse()
    .find((message) => message.role === 'user')
  const { suggestions, usage, ...metadata } = (answer.metadata ?? {}) as AssistantMessageMetadata
  return {
    question: question ? textOf(question) : null,
    questionFiles: question
      ? (question.parts as Part[]).filter((part) => part.type === 'file').length
      : 0,
    answer: (answer.parts as Part[]).map(keptPart),
    metadata: answer.metadata ? metadata : null,
  }
}

/** The tools an answer called, once each, in order. */
export function toolsOf(message: UIMessage) {
  const names = (message.parts as Part[])
    .filter((part) => typeof part.type === 'string' && part.type.startsWith('tool-'))
    .map((part) => part.type.slice(5) as string)
  return [...new Set(names)]
}

/** What answered, from the answer's metadata (older answers may lack some). */
export function answerFacts(message: UIMessage) {
  const metadata = (message.metadata ?? {}) as AssistantMessageMetadata
  return {
    model: metadata.model ?? null,
    effort: (metadata.effort ?? null) as AssistantEffort | null,
    page: metadata.page ?? null,
    promptVersion: metadata.promptVersion ?? null,
    tools: toolsOf(message),
  }
}

/** When a snapshot taken at `ratedAt` is dropped. */
export function snapshotExpiry(ratedAt: DateTime) {
  return ratedAt.plus({ days: FEEDBACK_RETENTION_DAYS })
}

/** Ratings rated before this moment lose their snapshot. */
export function snapshotCutoff(now: DateTime) {
  return now.minus({ days: FEEDBACK_RETENTION_DAYS })
}
