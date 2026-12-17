import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { convertToModelMessages, createUIMessageStream, stepCountIs, streamText } from 'ai'
import type { AssistantEffort, AssistantMessageMetadata } from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import type AssistantUsage from '#models/assistant_usage'
import AssistantConversationRepository from '#repositories/assistant_conversation_repository'
import AssistantUsageRepository from '#repositories/assistant_usage_repository'
import AssistantModels from '#assistant/models'
import { errorSummary, failureText } from '#assistant/failures'
import { contextBlock, SYSTEM_PROMPT } from '#assistant/prompt'
import { buildTools, PROMPT_VERSION, toolErrorMessage } from '#assistant/tools'
import type { ToolContext } from '#assistant/types'
import {
  addTokens,
  approvalData,
  continuedMetadata,
  forModel,
  hasContent,
  reasoningTimer,
  takeIncoming,
  tokensOf,
  type IncomingMessage,
} from '#assistant/messages'
import AssistantUsageService from '#services/assistant_usage_service'

/** How long a request may hold its conversation (a crashed one frees it after this). */
const BUSY_SECONDS = 180
/** Model calls per request: a question rarely needs more than three or four. */
const MAX_STEPS = 10

type ChatInput = {
  id: string
  effort?: AssistantEffort
  /** One of the store's models ("openai:gpt-6.2-sol"); the default when left out. */
  model?: string
  page?: string
  message: IncomingMessage
}

/**
 * A chat request with the store assistant: the daily limit, one request per
 * conversation at a time, and the answer streamed as AI SDK UI chunks
 * (`streamText` with the store's model and the tools of `#assistant/tools`).
 */
@inject()
export default class AssistantChatService {
  constructor(
    private models: AssistantModels,
    private conversations: AssistantConversationRepository,
    private usageRows: AssistantUsageRepository,
    private usage: AssistantUsageService
  ) {}

  /**
   * One chat request. Checks the model and the limit, takes the
   * conversation (409 while another request of it runs), then streams; the
   * conversation is saved at the end and released, whatever happens.
   */
  async chat(ctx: ToolContext, input: ChatInput, signal: AbortSignal) {
    const resolved = this.models.resolve(ctx.store, input.model)
    if (!resolved && input.model && this.models.enabled(ctx.store)) {
      throw new AppException(
        'Esse modelo não está mais disponível na loja. Escolha outro.',
        422,
        'E_ASSISTANT_MODEL'
      )
    }
    if (!resolved) {
      throw new AppException(
        'O assistente ainda não foi configurado nesta loja. Um gerente pode ligá-lo em Configurações.',
        503,
        'E_ASSISTANT_DISABLED'
      )
    }
    const usage = await this.usage.today(ctx.store.id)
    // Only new questions count against the limit: an approval answers one.
    if (input.message.role === 'user' && usage.used >= usage.limit) {
      throw new AppException(
        `A loja usou as ${usage.limit} mensagens de hoje do assistente. Amanhã libera de novo.`,
        429,
        'E_ASSISTANT_LIMIT'
      )
    }

    const conversation = await this.#open(ctx, input)
    const lease = await this.conversations.claim(conversation.id, BUSY_SECONDS)
    if (!lease) {
      throw new AppException(
        'O assistente ainda está respondendo nesta conversa.',
        409,
        'E_ASSISTANT_BUSY'
      )
    }
    // Read again under the lease: the previous answer may have been saved
    // between the first read and the claim.
    await conversation.refresh()

    let usageRow: AssistantUsage | null = null
    let skipModel = false
    const messages = structuredClone(conversation.uiMessages)
    try {
      const taken = takeIncoming(messages, input.message, contextBlock(ctx, input.page ?? null))
      skipModel = taken.skipModel
      if (taken.title) conversation.title ??= taken.title
      conversation.uiMessages = messages
      await conversation.save()
      // A repeated approval runs nothing and costs nothing.
      if (!skipModel)
        usageRow = await this.usageRows.record({
          storeId: ctx.store.id,
          userId: ctx.user.id,
          conversationId: conversation.id,
          model: resolved.choice.id,
          question: input.message.role === 'user',
        })
    } catch (error) {
      await this.conversations.release(conversation.id, lease)
      throw error
    }

    const effort = input.effort ?? 'fast'
    // The lease being extended: an answer stopped meanwhile is saved only
    // after it, and once the answer ended the lease isn't extended again.
    let extending = Promise.resolve()
    let ended = false
    return createUIMessageStream({
      originalMessages: messages,
      execute: async ({ writer }) => {
        if (skipModel || !usageRow) {
          writer.write({ type: 'start' })
          writer.write({ type: 'finish' })
          return
        }
        const record = usageRow
        const spent = { input: 0, output: 0, reasoning: 0, cachedInput: 0, cacheWrite: 0 }
        const { tools, toolApproval } = buildTools(ctx, {
          show: (toolCallId, preview, state) => {
            writer.write({ type: 'data-approval', id: toolCallId, data: { ...preview, state } })
          },
          stateOf: (toolCallId) => approvalData(messages, toolCallId)?.state ?? null,
        })
        const result = streamText({
          model: resolved.model,
          system: SYSTEM_PROMPT,
          messages: await convertToModelMessages(forModel(messages), {
            tools,
            // A call cut off by a closed panel never ran: the model doesn't see it.
            ignoreIncompleteToolCalls: true,
          }),
          tools,
          toolApproval,
          stopWhen: stepCountIs(MAX_STEPS),
          maxOutputTokens: 16000,
          reasoning: effort === 'deep' ? 'high' : 'low',
          providerOptions: this.models.providerOptions(resolved.choice, effort),
          abortSignal: signal,
          // Each step's tokens as it ends, so a stopped answer keeps what it
          // already cost; the lease grows with the answer.
          onStepFinish: async (step) => {
            const tokens = tokensOf(step.usage)
            spent.input += tokens.input
            spent.output += tokens.output
            spent.reasoning += tokens.reasoning
            spent.cachedInput += tokens.cachedInput
            spent.cacheWrite += step.usage.inputTokenDetails?.cacheWriteTokens ?? 0
            record.merge({
              inputTokens: spent.input,
              outputTokens: spent.output,
              reasoningTokens: spent.reasoning,
              cacheReadTokens: spent.cachedInput,
              cacheWriteTokens: spent.cacheWrite,
            })
            if (ended) return
            extending = this.conversations.extend(conversation.id, lease, BUSY_SECONDS)
            await extending
          },
        })
        // Usage of this answer, and the input of its last call: how full the context is.
        let contextTokens = 0
        // An approval continues its message: its tokens and thought times count too.
        const continued = continuedMetadata(messages, input.message)
        const ui = result.toUIMessageStream({
          sendReasoning: true,
          onError: (error) => {
            if (!toolErrorMessage(error))
              logger.error({ err: errorSummary(error) }, 'assistant: model call failed')
            return failureText(error)
          },
          messageMetadata: ({ part }) => {
            if (part.type === 'finish-step') contextTokens = part.usage.inputTokens ?? contextTokens
            if (part.type !== 'finish') return undefined
            return {
              model: resolved.choice.id,
              usage: { ...usage, used: usage.used + (input.message.role === 'user' ? 1 : 0) },
              tokens: addTokens(continued?.tokens, tokensOf(part.totalUsage)),
              contextTokens,
              effort,
              page: input.page ?? null,
              promptVersion: PROMPT_VERSION,
            } satisfies AssistantMessageMetadata
          },
        })
        writer.merge(ui.pipeThrough(reasoningTimer(continued?.reasoningMs)))
      },
      onError: (error) => {
        logger.error({ err: errorSummary(error) }, 'assistant: chat stream failed')
        return failureText(error)
      },
      onEnd: async ({ messages: ui }) => {
        ended = true
        try {
          await extending.catch(() => {})
          // A request that failed before its first word leaves nothing to keep.
          const kept = await this.conversations.saveMessages(
            conversation.id,
            lease,
            ui.filter(hasContent)
          )
          if (!kept) {
            // It outlived its lease and a newer request has the conversation.
            logger.warn({ conversationId: conversation.id }, 'assistant: late answer not saved')
          }
          await usageRow?.save()
        } catch (error) {
          logger.error({ err: errorSummary(error) }, 'assistant: saving the conversation failed')
        } finally {
          await this.conversations.release(conversation.id, lease)
        }
      },
    })
  }

  /** The conversation of this chat id, created on its first message. */
  async #open(ctx: ToolContext, input: ChatInput) {
    const owner = { storeId: ctx.store.id, userId: ctx.user.id }
    if (input.message.role === 'user') await this.conversations.createOnce(input.id, owner)
    return await this.conversations.findOwnInStore(owner.storeId, owner.userId, input.id)
  }
}
