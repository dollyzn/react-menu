import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type {
  AssistantFeedbackInput,
  AssistantInsights,
  AssistantMessageFeedback,
} from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import AssistantFeedbackStatus from '#enums/assistant_feedback_status'
import type User from '#models/user'
import UserRepository from '#repositories/user_repository'
import type Store from '#models/store'
import AssistantConversationRepository from '#repositories/assistant_conversation_repository'
import AssistantFeedbackRepository, {
  type Period,
} from '#repositories/assistant_feedback_repository'
import AssistantUsageRepository from '#repositories/assistant_usage_repository'
import { answerFacts, feedbackChoice, feedbackSnapshot, ratedAnswer } from '#assistant/feedback'
import { totalsBy } from '#assistant/usage'
import type { ToolContext } from '#assistant/types'

/** The start of a CASE: the new rating isn't the one saved. */
const FLIPPED = 'case when assistant_feedback.rating <> excluded.rating'

/** The period of the last `days` days and the same number of days before it. */
export function periodsOf(days: number, now = DateTime.now()) {
  const current: Period = { from: now.minus({ days }), to: now }
  const previous: Period = { from: now.minus({ days: days * 2 }), to: current.from }
  return { current, previous }
}

/** A person as the insights show them. */
export function personRef(user: User | undefined) {
  return user
    ? { id: user.id, name: user.name, email: user.email, avatarUrl: user.avatarUrl }
    : null
}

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
    if (!conversation) throw new AppException('Conversa não encontrada.', 404, 'E_NOT_FOUND')
    const messages = conversation.uiMessages
    const index = ratedAnswer(messages, messageId)
    const choice = feedbackChoice(input.rating, input.reasons, input.comment ?? null)
    const facts = answerFacts(messages[index])
    const now = new Date()

    await db
      .table('assistant_feedback')
      .insert({
        store_id: ctx.store.id,
        user_id: ctx.user.id,
        conversation_id: conversation.id,
        message_id: messageId,
        rating: choice.rating,
        reasons: JSON.stringify(choice.reasons),
        comment: choice.comment,
        snapshot: JSON.stringify(feedbackSnapshot(messages, index)),
        model: facts.model,
        effort: facts.effort,
        page: facts.page?.slice(0, 60) ?? null,
        prompt_version: facts.promptVersion,
        tools: JSON.stringify(facts.tools),
        status: AssistantFeedbackStatus.NEW,
        created_at: now,
        updated_at: now,
      })
      .onConflict(['conversation_id', 'message_id'])
      .merge({
        rating: choice.rating,
        reasons: JSON.stringify(choice.reasons),
        comment: choice.comment,
        // The answer may have grown since (an approval continues it).
        snapshot: db.raw('excluded.snapshot'),
        model: db.raw('excluded.model'),
        effort: db.raw('excluded.effort'),
        page: db.raw('excluded.page'),
        prompt_version: db.raw('excluded.prompt_version'),
        tools: db.raw('excluded.tools'),
        // Changed its mind: someone needs to look again, from scratch.
        status: db.raw(`${FLIPPED} then excluded.status else assistant_feedback.status end`),
        review_note: db.raw(`${FLIPPED} then null else assistant_feedback.review_note end`),
        reviewed_by_id: db.raw(`${FLIPPED} then null else assistant_feedback.reviewed_by_id end`),
        reviewed_at: db.raw(`${FLIPPED} then null else assistant_feedback.reviewed_at end`),
        updated_at: now,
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
    if (!conversation) throw new AppException('Conversa não encontrada.', 404, 'E_NOT_FOUND')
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
