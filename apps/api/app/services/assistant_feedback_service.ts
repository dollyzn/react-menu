import { inject } from '@adonisjs/core'
import type {
  AssistantFeedbackInput,
  AssistantInsights,
  AssistantMessageFeedback,
} from '@react-menu/contracts'
import UserRepository from '#repositories/user_repository'
import type Store from '#models/store'
import AssistantConversationRepository from '#repositories/assistant_conversation_repository'
import AssistantFeedbackRepository from '#repositories/assistant_feedback_repository'
import AssistantUsageRepository from '#repositories/assistant_usage_repository'
import { answerFacts, feedbackChoice, feedbackSnapshot, ratedAnswer } from '#assistant/feedback'
import { periodsOf, personRef } from '#assistant/insights'
import { totalsBy } from '#assistant/usage'
import type { ToolContext } from '#assistant/types'

/**
 * 👍/👎 on Pipo's answers: each person rates their own; managers see the
 * store's totals (never the answers) and who uses Pipo the most.
 */
@inject()
export default class AssistantFeedbackService {
  constructor(
    private conversations: AssistantConversationRepository,
    private feedback: AssistantFeedbackRepository,
    private usage: AssistantUsageRepository,
    private users: UserRepository
  ) {}

  /**
   * Rates an answer (again replaces it). Keeps the question and the answer
   * as they are now, and what answered. A new rating (👍 ↔ 👎) goes back to
   * the review.
   */
  async rate(
    ctx: ToolContext,
    conversationId: string,
    messageId: string,
    input: AssistantFeedbackInput
  ): Promise<AssistantMessageFeedback> {
    const conversation = await this.conversations.findOwnInStore(
      ctx.store.id,
      ctx.user.id,
      conversationId
    )
    const messages = conversation.uiMessages
    const index = ratedAnswer(messages, messageId)
    const choice = feedbackChoice(input.rating, input.reasons, input.comment ?? null)
    const facts = answerFacts(messages[index])
    await this.feedback.upsertForMessage({
      storeId: ctx.store.id,
      userId: ctx.user.id,
      conversationId: conversation.id,
      messageId,
      ...choice,
      snapshot: feedbackSnapshot(messages, index),
      ...facts,
      page: facts.page?.slice(0, 60) ?? null,
    })
    return choice
  }

  /** Takes the rating back (a second tap on the same thumb). */
  async clear(ctx: ToolContext, conversationId: string, messageId: string) {
    const conversation = await this.conversations.findOwnInStore(
      ctx.store.id,
      ctx.user.id,
      conversationId
    )
    const row = await this.feedback.findForMessageInStore(ctx.store.id, conversation.id, messageId)
    // Already gone: the same answer as removing it (a repeated request).
    await row?.delete()
  }

  /**
   * Managers: how useful Pipo was in the store (totals and the reasons,
   * never the answers) and who uses it the most, with what it cost.
   */
  async insights(store: Store, days: number): Promise<AssistantInsights> {
    const { current, previous } = periodsOf(days)
    // One after the other: inside a transaction they share one connection.
    const now = await this.feedback.counts(current, { storeId: store.id })
    const before = await this.feedback.counts(previous, { storeId: store.id })
    const reasons = await this.feedback.reasons(current, { storeId: store.id })
    const answers = await this.usage.questionsInStore(store.id, current)
    const rows = await this.usage.byPersonInStore(store.id, current)

    const offered = new Map([[store.id, store.assistantModels ?? []]])
    const people = totalsBy(rows, (row) => row.userId ?? null, offered).filter(
      (person) => person.requests > 0
    )
    const ids = people.map((person) => person.key).filter((id): id is string => id !== null)
    const users = await this.users.findMany(ids)
    return {
      days,
      current: now,
      previous: before,
      answers,
      reasons,
      people: people.slice(0, 10).map((person) => ({
        user: personRef(person.key ? users.get(person.key) : undefined),
        questions: person.questions,
        requests: person.requests,
        tokens: person.tokens,
        cost: person.cost,
        lastUsedAt: person.lastUsedAt?.toISOString() ?? null,
      })),
    }
  }
}
