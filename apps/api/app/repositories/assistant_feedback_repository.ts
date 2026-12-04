import db from '@adonisjs/lucid/services/db'
import type { DateTime } from 'luxon'
import type {
  AssistantFeedbackReason as Reason,
  AssistantRatingCount,
  AssistantRatingGroup,
} from '@react-menu/contracts'
import AssistantFeedback from '#models/assistant_feedback'
import AssistantFeedbackRating from '#enums/assistant_feedback_rating'
import AssistantFeedbackStatus from '#enums/assistant_feedback_status'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'

/** The admin list's filters (`/admin/assistant/feedback`). */
export type FeedbackFilters = {
  rating?: AssistantFeedbackRating[]
  status?: AssistantFeedbackStatus[]
  reasons?: Reason[]
  storeId?: string
  model?: string[]
  /** Searches the question and the comment. */
  search?: string
  sort?: 'createdAt:desc' | 'createdAt:asc'
  page?: number
  perPage?: number
}
export type FeedbackFacet = 'rating' | 'status' | 'model'

/** A period: [from, to). */
export type Period = { from: DateTime; to: DateTime }

type Scope = { storeId?: string }

const UP = AssistantFeedbackRating.UP
const DOWN = AssistantFeedbackRating.DOWN

/** 👍 and 👎 as selected columns. */
const ratingColumns = () => [
  db.raw(`count(*) filter (where rating = '${UP}')::int as up`),
  db.raw(`count(*) filter (where rating = '${DOWN}')::int as down`),
]

const counted = (row: any): AssistantRatingCount => ({
  up: Number(row?.up ?? 0),
  down: Number(row?.down ?? 0),
})

/**
 * Ratings of Pipo's answers. A store's are read through the store
 * (`...InStore`); the unscoped reads are the super users' review, across
 * stores.
 */
export default class AssistantFeedbackRepository {
  /** The rating of one answer of a conversation in the store. */
  async findForMessageInStore(storeId: string, conversationId: string, messageId: string) {
    return await AssistantFeedback.query().where({ storeId, conversationId, messageId }).first()
  }

  /** A conversation's ratings, by message id (the conversation's detail). */
  async byConversationInStore(storeId: string, conversationId: string) {
    const rows = await AssistantFeedback.query()
      .where({ storeId, conversationId })
      .select('messageId', 'rating', 'reasons', 'comment')
    return new Map(rows.map((row) => [row.messageId, row]))
  }

  /** Clears the snapshots older than the cutoff; how many. */
  async pruneSnapshots(cutoff: DateTime) {
    const updated = await db
      .from('assistant_feedback')
      .whereNotNull('snapshot')
      .where('created_at', '<', cutoff.toJSDate())
      .update({ snapshot: null, updated_at: new Date() })
    return Number(Array.isArray(updated) ? updated.length : updated)
  }

  /** 👍 and 👎 in a period (one store, or all). */
  async counts(period: Period, scope: Scope = {}) {
    const [row] = await this.#inPeriod(period, scope).select(...ratingColumns())
    return counted(row)
  }

  /** Why the 👎 of a period, most first. */
  async reasons(period: Period, scope: Scope = {}) {
    const rows = await this.#inPeriod(period, scope)
      .where('rating', DOWN)
      .joinRaw('cross join lateral jsonb_array_elements_text(reasons) as reason')
      .select('reason')
      .count('* as count')
      .groupBy('reason')
      .orderBy('count', 'desc')
    return rows.map((row) => ({ reason: row.reason as Reason, count: Number(row.count) }))
  }

  /** 👎 nobody reviewed yet. */
  async pending() {
    const [row] = await db
      .from('assistant_feedback')
      .where('rating', DOWN)
      .where('status', AssistantFeedbackStatus.NEW)
      .count('* as total')
    return Number(row.total)
  }

  /** 👍 and 👎 per business day. */
  async daily(period: Period) {
    const rows = await this.#inPeriod(period, {})
      .select(
        db.raw('to_char((created_at at time zone ?)::date, ?) as date', [
          BUSINESS_TIMEZONE,
          'YYYY-MM-DD',
        ])
      )
      .select(...ratingColumns())
      .groupBy('date')
      .orderBy('date')
    return rows.map((row) => ({ date: String(row.date), ...counted(row) }))
  }

  /** 👍 and 👎 per value of a column (model, effort, page, prompt version). */
  async byColumn(period: Period, column: 'model' | 'effort' | 'page' | 'prompt_version') {
    const rows = await this.#inPeriod(period, {})
      .whereNotNull(column)
      .select(`${column} as key`, ...ratingColumns())
      .groupBy(column)
      .orderByRaw('count(*) desc')
      .limit(20)
    return rows.map((row): AssistantRatingGroup => ({ key: String(row.key), ...counted(row) }))
  }

  /** 👍 and 👎 per tool the answer called. */
  async byTool(period: Period) {
    const rows = await this.#inPeriod(period, {})
      .joinRaw('cross join lateral jsonb_array_elements_text(tools) as tool')
      .select('tool as key', ...ratingColumns())
      .groupBy('tool')
      .orderByRaw('count(*) desc')
      .limit(30)
    return rows.map((row): AssistantRatingGroup => ({ key: String(row.key), ...counted(row) }))
  }

  /** The admin list: newest first, with the store and the person. */
  async paginate(filters: FeedbackFilters) {
    return await this.#filtered(filters)
      .preload('store')
      .preload('user')
      .orderBy('created_at', filters.sort === 'createdAt:asc' ? 'asc' : 'desc')
      .orderBy('id')
      .paginate(filters.page ?? 1, filters.perPage ?? 20)
  }

  /** How many rows each option of a filter would show (the others apply, its own doesn't). */
  async facets(filters: FeedbackFilters) {
    const count = async (facet: FeedbackFacet) => {
      const rows = await this.#filtered(filters, facet)
        .select(facet)
        .count('* as total')
        .groupBy(facet)
        .pojo<Record<string, string | number>>()
      return Object.fromEntries(rows.map((row) => [String(row[facet]), Number(row.total)]))
    }
    // One after the other: inside a transaction they share one connection.
    const rating = await count('rating')
    const status = await count('status')
    const model = await count('model')
    return { rating, status, model }
  }

  async find(id: string) {
    return await AssistantFeedback.query()
      .where('id', id)
      .preload('store')
      .preload('user')
      .preload('reviewedBy')
      .firstOrFail()
  }

  #inPeriod(period: Period, scope: Scope) {
    return db
      .from('assistant_feedback')
      .if(scope.storeId, (query) => query.where('store_id', scope.storeId!))
      .where('created_at', '>=', period.from.toJSDate())
      .where('created_at', '<', period.to.toJSDate())
  }

  #filtered(filters: FeedbackFilters, except?: FeedbackFacet) {
    const use = (facet: FeedbackFacet, values?: string[]) =>
      except !== facet && Boolean(values?.length)
    const search = filters.search?.trim()
    return AssistantFeedback.query()
      .if(filters.storeId, (query) => query.where('store_id', filters.storeId!))
      .if(use('rating', filters.rating), (query) => query.whereIn('rating', filters.rating!))
      .if(use('status', filters.status), (query) => query.whereIn('status', filters.status!))
      .if(use('model', filters.model), (query) => query.whereIn('model', filters.model!))
      .if(filters.reasons?.length, (query) =>
        query.whereRaw('reasons \\?| ?::text[]', [filters.reasons!])
      )
      .if(search, (query) => {
        // The text as typed: % and _ are letters here, not wildcards.
        const pattern = `%${search!.replace(/[\\%_]/g, (char) => `\\${char}`)}%`
        query.where((inner) =>
          inner
            .whereRaw("comment ilike ? escape '\\'", [pattern])
            .orWhereRaw("snapshot->>'question' ilike ? escape '\\'", [pattern])
        )
      })
  }
}
