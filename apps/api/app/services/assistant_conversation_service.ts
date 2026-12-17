import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { generateText, Output } from 'ai'
import { z } from 'zod'
import type {
  AssistantConversationDetail,
  AssistantConversationSummary,
  AssistantSuggestions,
} from '@react-menu/contracts'
import AssistantConversationRepository from '#repositories/assistant_conversation_repository'
import AssistantFeedbackRepository from '#repositories/assistant_feedback_repository'
import AssistantUsageRepository from '#repositories/assistant_usage_repository'
import AssistantModels from '#assistant/models'
import { errorSummary } from '#assistant/failures'
import { tokensOf } from '#assistant/messages'
import { suggestionsPrompt } from '#assistant/prompt'
import {
  keptSuggestions,
  suggestionsOf,
  suggestionsTranscript,
  waitsForApproval,
} from '#assistant/suggestions'
import type { ToolContext } from '#assistant/types'

/** One person's conversations with Pipo in one store, and the next questions he suggests. */
@inject()
export default class AssistantConversationService {
  constructor(
    private models: AssistantModels,
    private conversations: AssistantConversationRepository,
    private feedback: AssistantFeedbackRepository,
    private usage: AssistantUsageRepository
  ) {}

  async list(ctx: ToolContext): Promise<AssistantConversationSummary[]> {
    const rows = await this.conversations.listOwnInStore(ctx.store.id, ctx.user.id)
    return rows.map((row) => ({ id: row.id, title: row.title, updatedAt: row.updatedAt.toISO()! }))
  }

  async find(ctx: ToolContext, id: string): Promise<AssistantConversationDetail> {
    const row = await this.#own(ctx, id)
    const ratings = await this.feedback.byConversationInStore(ctx.store.id, row.id)
    return {
      id: row.id,
      title: row.title,
      updatedAt: row.updatedAt.toISO()!,
      messages: row.uiMessages,
      feedback: Object.fromEntries(
        [...ratings].map(([messageId, rating]) => [
          messageId,
          { rating: rating.rating, reasons: rating.reasons, comment: rating.comment },
        ])
      ),
    }
  }

  /**
   * Deleting a conversation also drops the answers kept with its ratings
   * (a trigger in the database, see the assistant_feedback migration).
   */
  async remove(ctx: ToolContext, id: string) {
    const row = await this.#own(ctx, id)
    await row.delete()
  }

  /** Another person's or another store's conversation doesn't exist for you. */
  async #own(ctx: ToolContext, id: string) {
    return await this.conversations.findOwnInStore(ctx.store.id, ctx.user.id, id)
  }

  /**
   * Three next questions for the conversation's last answer, from the same
   * model (a short call of its own). Nothing while a change waits for
   * approval (the card is the next step). Not a question: outside the daily
   * limit, but its tokens count in the cost.
   */
  async suggestions(
    ctx: ToolContext,
    id: string,
    model: string | undefined
  ): Promise<AssistantSuggestions> {
    const conversation = await this.#own(ctx, id)
    const last = conversation.uiMessages.at(-1)
    const none = { messageId: last?.id ?? null, suggestions: [] }
    if (!last || last.role !== 'assistant') return none
    if (waitsForApproval(last)) return none
    // Asked once per answer: repeating the request costs nothing.
    const kept = keptSuggestions(last)
    if (kept) return { messageId: last.id, suggestions: kept }
    const resolved = this.models.resolve(ctx.store, model)
    if (!resolved) return none

    try {
      const result = await generateText({
        model: resolved.model,
        system: suggestionsPrompt(ctx.role),
        prompt: suggestionsTranscript(conversation.uiMessages),
        output: Output.object({
          // No length limits in the schema (not every provider takes them): trimmed after.
          schema: z.object({ suggestions: z.array(z.string()) }),
        }),
        // A short list: no thinking, so the tokens go to the answer.
        reasoning: 'none',
        maxOutputTokens: 4000,
        abortSignal: AbortSignal.timeout(20_000),
      })
      await this.usage.record({
        storeId: ctx.store.id,
        userId: ctx.user.id,
        conversationId: conversation.id,
        model: resolved.choice.id,
        question: false,
        tokens: {
          ...tokensOf(result.totalUsage),
          cacheWrite: result.totalUsage.inputTokenDetails?.cacheWriteTokens ?? 0,
        },
      })
      const suggestions = suggestionsOf(result.output.suggestions)
      await this.conversations.keepSuggestions(conversation.id, last.id, suggestions)
      return { messageId: last.id, suggestions }
    } catch (error) {
      // Extra, never in the way: the panel keeps its own suggestions (and
      // this answer isn't asked again).
      logger.warn({ err: errorSummary(error) }, 'assistant: suggestions failed')
      await this.conversations.keepSuggestions(conversation.id, last.id, [])
      return none
    }
  }
}
