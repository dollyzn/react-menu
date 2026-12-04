import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import type {
  AssistantAdminOverview,
  AssistantAdminUsage,
  AssistantEffort,
  AssistantFeedbackDetail,
  AssistantFeedbackReviewInput,
  AssistantFeedbackRow,
} from '@react-menu/contracts'
import type AssistantFeedback from '#models/assistant_feedback'
import type User from '#models/user'
import AssistantFeedbackRepository, {
  type FeedbackFilters,
} from '#repositories/assistant_feedback_repository'
import AssistantUsageRepository from '#repositories/assistant_usage_repository'
import StoreRepository from '#repositories/store_repository'
import UserRepository from '#repositories/user_repository'
import { snapshotExpiry } from '#assistant/feedback'
import { PROMPT_VERSION } from '#assistant/prompt'
import { grandTotal, totalsBy, type OfferedModels } from '#assistant/usage'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { periodsOf, personRef } from '#services/assistant_feedback_service'

/** A rating as the review list shows it. */
function rowOf(feedback: AssistantFeedback): AssistantFeedbackRow {
  const question = feedback.snapshot?.question ?? null
  return {
    id: feedback.id,
    rating: feedback.rating,
    reasons: feedback.reasons,
    comment: feedback.comment,
    status: feedback.status,
    model: feedback.model,
    effort: feedback.effort as AssistantEffort | null,
    page: feedback.page,
    promptVersion: feedback.promptVersion,
    tools: feedback.tools,
    question: question && question.length > 200 ? `${question.slice(0, 199)}…` : question,
    hasSnapshot: feedback.snapshot !== null,
    store: { id: feedback.store.id, name: feedback.store.name, slug: feedback.store.slug },
    user: personRef(feedback.user ?? undefined),
    createdAt: feedback.createdAt.toISO()!,
    reviewedAt: feedback.reviewedAt?.toISO() ?? null,
  }
}

/**
 * The super users' view of Pipo (`/admin/assistant/*`): every rating with
 * the answer, its review, the numbers per model, tool, screen and prompt
 * version, and usage across stores.
 */
@inject()
export default class AssistantAdminService {
  constructor(
    private feedback: AssistantFeedbackRepository,
    private usage: AssistantUsageRepository,
    private stores: StoreRepository,
    private users: UserRepository
  ) {}

  async overview(days: number): Promise<AssistantAdminOverview> {
    const { current, previous } = periodsOf(days)
    // One after the other: inside a transaction they share one connection.
    const now = await this.feedback.counts(current)
    const before = await this.feedback.counts(previous)
    const answers = await this.usage.questions(current)
    const pending = await this.feedback.pending()
    const ratedDays = await this.feedback.daily(current)
    const reasons = await this.feedback.reasons(current)
    const byModel = await this.feedback.byColumn(current, 'model')
    const byEffort = await this.feedback.byColumn(current, 'effort')
    const byPage = await this.feedback.byColumn(current, 'page')
    const byPromptVersion = await this.feedback.byColumn(current, 'prompt_version')
    const byTool = await this.feedback.byTool(current)

    // Every day of the period, the quiet ones too (a chart without gaps).
    const rated = new Map(ratedDays.map((day) => [day.date, day]))
    const daily = daysOf(current.to, days).map(
      (date) => rated.get(date) ?? { date, up: 0, down: 0 }
    )
    return {
      days,
      current: now,
      previous: before,
      answers,
      pending,
      daily,
      reasons,
      byModel,
      byEffort,
      byTool,
      byPage,
      byPromptVersion,
      promptVersion: PROMPT_VERSION,
    }
  }

  async list(filters: FeedbackFilters & { facets?: boolean }) {
    const page = await this.feedback.paginate(filters)
    const facets = filters.facets ? await this.feedback.facets(filters) : undefined
    return { data: page.all().map(rowOf), meta: { ...page.getMeta(), facets } }
  }

  async detail(id: string): Promise<AssistantFeedbackDetail> {
    const feedback = await this.feedback.find(id)
    return this.#detail(feedback)
  }

  async review(id: string, input: AssistantFeedbackReviewInput, reviewer: User) {
    const feedback = await this.feedback.find(id)
    if (input.status !== undefined) feedback.status = input.status
    if (input.reviewNote !== undefined) feedback.reviewNote = input.reviewNote || null
    feedback.reviewedById = reviewer.id
    feedback.reviewedAt = DateTime.now()
    await feedback.save()
    await feedback.load('reviewedBy')
    return this.#detail(feedback)
  }

  /** Removes a rating for good (a test, something that shouldn't be kept). */
  async remove(id: string) {
    const feedback = await this.feedback.find(id)
    await feedback.delete()
  }

  /** Usage of every store: who uses Pipo the most, which stores, what it cost per day. */
  async usageReport(days: number): Promise<AssistantAdminUsage> {
    const { current } = periodsOf(days)
    // One after the other: inside a transaction they share one connection.
    const people = await this.usage.byPerson(current)
    const dailyRows = await this.usage.daily(current)
    const stores = await this.stores.findMany(people.map((row) => row.storeId))
    const offered: OfferedModels = new Map(
      [...stores.values()].map((store) => [store.id, store.assistantModels ?? []])
    )

    const total = grandTotal(people, offered)
    const perPerson = totalsBy(people, (row) => row.userId ?? null, offered).slice(0, 25)
    const users = await this.users.findMany(
      perPerson.map((person) => person.key).filter((id): id is string => id !== null)
    )
    const perStore = totalsBy(people, (row) => row.storeId, offered)
    const perDay = new Map(
      totalsBy(dailyRows, (row) => row.date, offered).map((day) => [day.key, day])
    )
    const storeRef = (id: string) => {
      const store = stores.get(id)
      return { id, name: store?.name ?? 'Loja apagada', slug: store?.slug ?? '' }
    }
    return {
      days,
      total: {
        questions: total.questions,
        requests: total.requests,
        tokens: total.tokens,
        cost: total.cost ?? 0,
        partial: total.partial,
      },
      daily: daysOf(current.to, days).map((date) => ({
        date,
        questions: perDay.get(date)?.questions ?? 0,
        cost: perDay.get(date)?.cost ?? 0,
      })),
      stores: perStore.map((store) => ({
        store: storeRef(store.key),
        questions: store.questions,
        requests: store.requests,
        tokens: store.tokens,
        cost: store.cost,
        people: new Set(people.filter((row) => row.storeId === store.key).map((row) => row.userId))
          .size,
      })),
      people: perPerson.map((person) => ({
        user: personRef(person.key ? users.get(person.key) : undefined),
        questions: person.questions,
        requests: person.requests,
        tokens: person.tokens,
        cost: person.cost,
        lastUsedAt: person.lastUsedAt?.toISOString() ?? null,
        stores: person.storeIds.map((id) => ({ id, name: storeRef(id).name })),
      })),
    }
  }

  #detail(feedback: AssistantFeedback): AssistantFeedbackDetail {
    return {
      ...rowOf(feedback),
      snapshot: feedback.snapshot,
      snapshotExpiresAt: feedback.snapshot ? snapshotExpiry(feedback.createdAt).toISO()! : null,
      reviewNote: feedback.reviewNote,
      reviewedBy: feedback.reviewedBy
        ? { id: feedback.reviewedBy.id, name: feedback.reviewedBy.name }
        : null,
    }
  }
}

/** The last `days` business days up to `to` (today included), as YYYY-MM-DD. */
function daysOf(to: DateTime, days: number) {
  const last = to.setZone(BUSINESS_TIMEZONE).startOf('day')
  return Array.from({ length: days }, (_, index) =>
    last.minus({ days: days - 1 - index }).toISODate()!
  )
}
