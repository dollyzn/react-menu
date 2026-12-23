import type { LanguageModelUsage, UIMessage, UIMessageChunk } from 'ai'
import type { AssistantMessageMetadata, AssistantTokens } from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import { contextWindow } from '#assistant/context_window'
import { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGES, MAX_TEXT } from '#validators/assistant'

/**
 * The assistant's conversation as AI SDK UI messages: reading what the
 * panel sends, answering the writes that wait for approval, and what the
 * model reads. Pure (no database, no model): `AssistantChatService` loads the
 * conversation, calls these, streams and saves.
 */

/** A message as the panel sends it: the person's question, or their answers to approvals. */
export type IncomingMessage = { id: string; role: 'user' | 'assistant'; parts: unknown[] }

export const DENIED_REASON = 'A pessoa recusou a ação no painel; nada foi alterado.'
export const SKIPPED_REASON =
  'A pessoa não respondeu à aprovação e mandou outra mensagem; nada foi alterado.'

type Part = Record<string, any>
/** The context block of a person's message (who, where, when) is kept in its metadata. */
type Metadata = { context?: string }

const invalid = (message: string) => new AppException(message, 422, 'E_ASSISTANT_INVALID_MESSAGE')

/** The person's message for the history: text and up to four photos (data URLs). */
export function readUserMessage(message: IncomingMessage, context: string): UIMessage {
  const parts = message.parts as Part[]
  const text = parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('\n')
    .trim()
  if (text.length > MAX_TEXT) throw invalid(`Mensagem longa demais (até ${MAX_TEXT} caracteres).`)

  const files = parts.filter((part) => part?.type === 'file')
  if (files.length > MAX_IMAGES) throw invalid(`Envie até ${MAX_IMAGES} fotos por mensagem.`)
  const images = files.map((file) => {
    const mediaType = String(file.mediaType ?? '') as (typeof IMAGE_TYPES)[number]
    const prefix = `data:${mediaType};base64,`
    const url = typeof file.url === 'string' ? file.url : ''
    if (!IMAGE_TYPES.includes(mediaType) || !url.startsWith(prefix)) {
      throw invalid('Só dá para enviar fotos (JPG, PNG, WebP ou GIF).')
    }
    const data = url.slice(prefix.length)
    if (!/^[A-Za-z0-9+/]+=*$/.test(data) || (data.length * 3) / 4 > MAX_IMAGE_BYTES) {
      throw invalid('A foto é grande demais ou está corrompida.')
    }
    return {
      type: 'file' as const,
      mediaType,
      url,
      ...(typeof file.filename === 'string' ? { filename: file.filename.slice(0, 120) } : {}),
    }
  })
  if (!text && !images.length) throw invalid('Escreva uma mensagem.')

  return {
    id: message.id,
    role: 'user',
    metadata: { context } satisfies Metadata,
    parts: [...(text ? [{ type: 'text' as const, text }] : []), ...images],
  }
}

/** The person's answers to the writes that waited: approval id → approved. */
export function readApprovals(message: IncomingMessage) {
  const answers = new Map<string, boolean>()
  for (const part of message.parts as Part[]) {
    const approval = part?.approval
    if (
      typeof part?.type === 'string' &&
      part.type.startsWith('tool-') &&
      typeof approval?.id === 'string' &&
      typeof approval?.approved === 'boolean'
    ) {
      answers.set(approval.id, approval.approved)
    }
  }
  return answers
}

/**
 * Applies answers to the tool parts still waiting for one (`answer` gives
 * true/false, or null to decline one left unanswered). Returns how many changed.
 */
export function answerApprovals(
  messages: UIMessage[],
  answer: (approvalId: string) => boolean | null | undefined
) {
  let changed = 0
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    message.parts = message.parts.map((part: Part) => {
      if (part.state !== 'approval-requested' || !part.approval?.id) return part
      const approved = answer(part.approval.id)
      if (approved === undefined) return part
      changed++
      if (approved === null) {
        return {
          ...part,
          state: 'output-denied',
          approval: { id: part.approval.id, approved: false, reason: SKIPPED_REASON },
        }
      }
      return {
        ...part,
        state: 'approval-responded',
        approval: {
          id: part.approval.id,
          approved,
          ...(approved ? {} : { reason: DENIED_REASON }),
        },
      }
    }) as UIMessage['parts']
  }
  return changed
}

/** An assistant message with something in it (a failed request leaves only `step-start`). */
export const hasContent = (message: UIMessage) =>
  message.role !== 'assistant' || message.parts.some((part) => part.type !== 'step-start')

/**
 * What the model reads: each person's message starts with its context
 * block, and replies cut off (the panel closed, "Parar", a failed call) go
 * as plain text. Their reasoning and the provider's item ids stay out:
 * OpenAI refuses a whole conversation with a reasoning item whose answer
 * never came, and every later message would fail. A long conversation goes
 * through `contextWindow`: old turns light, the oldest left out.
 */
export function forModel(messages: UIMessage[]): UIMessage[] {
  return contextWindow(
    messages.filter(hasContent).map((message) => {
      if (message.role === 'user') {
        const context = (message.metadata as Metadata | undefined)?.context
        return context
          ? { ...message, parts: [{ type: 'text', text: context }, ...message.parts] }
          : message
      }
      const cut = (message.parts as Part[]).some((part) => part.state === 'streaming')
      if (!cut) return message
      return {
        ...message,
        parts: (message.parts as Part[])
          .filter((part) => part.type !== 'reasoning')
          .map(({ providerMetadata: _meta, callProviderMetadata: _call, ...part }) => part),
      } as UIMessage
    })
  )
}

/** The data part a write's approval card was drawn from (its preview and what it read). */
export function approvalData(messages: UIMessage[], toolCallId: string) {
  for (const message of messages) {
    for (const part of message.parts as Part[]) {
      if (part.type === 'data-approval' && part.id === toolCallId) return part.data
    }
  }
  return null
}

/** The AI SDK's usage as the panel shows it. */
export function tokensOf(usage: LanguageModelUsage): AssistantTokens {
  return {
    input: usage.inputTokens ?? 0,
    output: usage.outputTokens ?? 0,
    reasoning: usage.outputTokenDetails?.reasoningTokens ?? 0,
    cachedInput: usage.inputTokenDetails?.cacheReadTokens ?? 0,
  }
}

/** A message with a write that was approved (applied, or tried). */
export function changedData(message: UIMessage) {
  return message.parts.some(
    (part: any) => part.type?.startsWith('tool-') && part.approval?.approved === true
  )
}

export function addTokens(a: AssistantTokens | undefined, b: AssistantTokens): AssistantTokens {
  if (!a) return b
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    reasoning: a.reasoning + b.reasoning,
    cachedInput: a.cachedInput + b.cachedInput,
  }
}

/**
 * Puts the incoming message into the conversation (`messages`, changed in
 * place). A question declines the writes left unanswered and, sent again
 * ("Gerar de novo", an edit), replaces itself and what came after it,
 * unless that already changed the store's data. Answers to approvals apply
 * only to the last reply's writes still waiting: a repeated approval
 * answers nothing, and `skipModel` says so. `title` names a new
 * conversation after its first question.
 */
export function takeIncoming(
  messages: UIMessage[],
  incoming: IncomingMessage,
  context: string
): { skipModel: boolean; title: string | null } {
  if (incoming.role === 'user') {
    const message = readUserMessage(incoming, context)
    // Writes left unanswered are declined by the next message.
    answerApprovals(messages, () => null)
    // The same message again ("Gerar de novo", or an edit): it replaces
    // itself and what came after it. Only a question replaces a question.
    const again = messages.findIndex((row) => row.role === 'user' && row.id === message.id)
    if (again >= 0) {
      // Asking again would drop a change already made, and the model
      // would make it twice.
      if (messages.slice(again).some(changedData)) {
        throw new AppException(
          'Essa resposta já mudou dados da loja. Mande uma nova mensagem em vez de gerar de novo.',
          409,
          'E_ASSISTANT_CHANGED'
        )
      }
      messages.length = again
    }
    messages.push(message)
    const text = message.parts.find((part) => part.type === 'text')
    const title = (text?.type === 'text' ? text.text : 'Foto do cardápio')
      .replace(/\s+/g, ' ')
      .slice(0, 80)
    return { skipModel: false, title }
  }
  const last = messages.at(-1)
  const answers = readApprovals(incoming)
  // Only the last answer's writes, and only while they wait: a repeated
  // approval finds nothing to answer and runs nothing.
  const answered =
    last?.role === 'assistant' && last.id === incoming.id
      ? answerApprovals([last], (id) => answers.get(id))
      : 0
  // A write the answer left out is declined: the model never gets a call
  // that has neither a result nor an approval (providers refuse it).
  if (answered > 0) answerApprovals([last!], () => null)
  return { skipModel: answered === 0, title: null }
}

/** An approval continues the last reply: its metadata (tokens, thought times) carries on. */
export function continuedMetadata(messages: UIMessage[], incoming: Pick<IncomingMessage, 'role'>) {
  const last = messages.at(-1)
  return last?.role === 'assistant' && incoming.role === 'assistant'
    ? (last.metadata as AssistantMessageMetadata | undefined)
    : undefined
}

/**
 * How long each thought took (the AI SDK doesn't time them): passes the
 * stream through and, after each thought ends, sends the list as message
 * metadata, continuing `previous` (the reply's own list, if any).
 */
export function reasoningTimer(
  previous: number[] | null | undefined,
  now: () => number = Date.now
) {
  const reasoningMs = [...(previous ?? [])]
  const started = new Map<string, number>()
  return new TransformStream<UIMessageChunk, UIMessageChunk>({
    transform(chunk, controller) {
      controller.enqueue(chunk)
      if (chunk.type === 'reasoning-start') started.set(chunk.id, now())
      if (chunk.type === 'reasoning-end' && started.has(chunk.id)) {
        reasoningMs.push(now() - started.get(chunk.id)!)
        controller.enqueue({
          type: 'message-metadata',
          messageMetadata: { reasoningMs: [...reasoningMs] },
        })
      }
    },
  })
}
