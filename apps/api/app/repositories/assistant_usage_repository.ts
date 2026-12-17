import db from '@adonisjs/lucid/services/db'
import type { DateTime } from 'luxon'
import AssistantUsage from '#models/assistant_usage'
import type { Period } from '#assistant/insights'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'

/** Token sums as selected columns. */
const tokenColumns = () => [
  db.raw('count(*) filter (where question)::int as questions'),
  db.raw('count(*)::int as requests'),
  db.raw('coalesce(sum(input_tokens), 0)::bigint as input'),
  db.raw('coalesce(sum(output_tokens), 0)::bigint as output'),
  db.raw('coalesce(sum(reasoning_tokens), 0)::bigint as reasoning'),
  db.raw('coalesce(sum(cache_read_tokens), 0)::bigint as cached'),
  db.raw('coalesce(sum(cache_write_tokens), 0)::bigint as written'),
]

export type UsageSums = {
  questions: number
  requests: number
  tokens: { input: number; output: number; reasoning: number; cachedInput: number }
  cacheWrite: number
}

export const sumsOf = (row: any): UsageSums => ({
  questions: Number(row.questions ?? 0),
  requests: Number(row.requests ?? 0),
  tokens: {
    input: Number(row.input ?? 0),
    output: Number(row.output ?? 0),
    reasoning: Number(row.reasoning ?? 0),
    cachedInput: Number(row.cached ?? 0),
  },
  cacheWrite: Number(row.written ?? 0),
})

/**
 * Pipo's usage rows (one per model request). A store's through the store
 * (`...InStore`); the unscoped reads are the super users' view of every store.
 */
export default class AssistantUsageRepository {
  /** Records a model request; its tokens come now or step by step, on the row. */
  async record(row: {
    storeId: string
    userId: string
    conversationId: string
    model: string
    /** A new question (counts in the daily limit); an approval or the suggestions aren't. */
    question: boolean
    tokens?: UsageSums['tokens'] & { cacheWrite: number }
  }) {
    const { tokens, ...rest } = row
    return await AssistantUsage.create({
      ...rest,
      ...(tokens && {
        inputTokens: tokens.input,
        outputTokens: tokens.output,
        reasoningTokens: tokens.reasoning,
        cacheReadTokens: tokens.cachedInput,
        cacheWriteTokens: tokens.cacheWrite,
      }),
    })
  }

  /** The store's totals since a moment (today against the daily limit). */
  async sumsInStore(storeId: string, since: DateTime) {
    const [row] = await db
      .from('assistant_usages')
      .where('store_id', storeId)
      .where('created_at', '>=', since.toJSDate())
      .select(...tokenColumns())
    return sumsOf(row)
  }

  /** Answers given (new questions) in a period. */
  async questionsInStore(storeId: string, period: Period) {
    return await this.#questions(period, storeId)
  }

  async questions(period: Period) {
    return await this.#questions(period)
  }

  /**
   * Usage per person and model of a store (the cost needs the model), with
   * each person's last request.
   */
  async byPersonInStore(storeId: string, period: Period) {
    return await this.#byPerson(period, storeId)
  }

  /** The same across stores (a person may use several). */
  async byPerson(period: Period) {
    return await this.#byPerson(period)
  }

  /** Usage per model of a store since a moment (the cost estimate of the settings). */
  async byModelInStore(storeId: string, since: DateTime) {
    const rows = await db
      .from('assistant_usages')
      .where('store_id', storeId)
      .where('created_at', '>=', since.toJSDate())
      .select('model', ...tokenColumns())
      .groupBy('model')
      .orderBy('model')
    return rows.map((row) => ({ model: String(row.model), ...sumsOf(row) }))
  }

  /** Usage per business day, store and model (the daily cost). */
  async daily(period: Period) {
    const rows = await this.#inPeriod(period)
      .select(
        db.raw('to_char((created_at at time zone ?)::date, ?) as date', [
          BUSINESS_TIMEZONE,
          'YYYY-MM-DD',
        ]),
        'store_id',
        'model',
        ...tokenColumns()
      )
      .groupBy('date', 'store_id', 'model')
      .orderBy('date')
    return rows.map((row) => ({
      date: String(row.date),
      storeId: String(row.store_id),
      model: String(row.model),
      ...sumsOf(row),
    }))
  }

  async #questions(period: Period, storeId?: string) {
    const [row] = await this.#inPeriod(period, storeId).where('question', true).count('* as total')
    return Number(row.total)
  }

  async #byPerson(period: Period, storeId?: string) {
    const rows = await this.#inPeriod(period, storeId)
      .select('user_id', 'model', 'store_id', ...tokenColumns())
      .select(db.raw('max(created_at) as last_used_at'))
      .groupBy('user_id', 'model', 'store_id')
    return rows.map((row) => ({
      userId: (row.user_id as string | null) ?? null,
      storeId: String(row.store_id),
      model: String(row.model),
      lastUsedAt: row.last_used_at ? new Date(row.last_used_at) : null,
      ...sumsOf(row),
    }))
  }

  #inPeriod(period: Period, storeId?: string) {
    return db
      .from('assistant_usages')
      .if(storeId, (query) => query.where('store_id', storeId!))
      .where('created_at', '>=', period.from.toJSDate())
      .where('created_at', '<', period.to.toJSDate())
  }
}
