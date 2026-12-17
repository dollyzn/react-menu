import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import type {
  AssistantCostPeriod,
  AssistantCosts,
  AssistantUsage as Usage,
} from '@react-menu/contracts'
import type Store from '#models/store'
import AssistantUsageRepository from '#repositories/assistant_usage_repository'
import { priceOf, usageCost } from '#assistant/pricing'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import env from '#start/env'

const DEFAULT_DAILY_LIMIT = 200

const now = () => DateTime.now().setZone(BUSINESS_TIMEZONE)

/** What the store spent with Pipo: today against the daily limit, and the estimated cost. */
@inject()
export default class AssistantUsageService {
  constructor(private usage: AssistantUsageRepository) {}

  /** Requests and tokens of the store today (business day). */
  async today(storeId: string): Promise<Usage> {
    const sums = await this.usage.sumsInStore(storeId, now().startOf('day'))
    return {
      used: sums.questions,
      limit: env.get('ASSISTANT_DAILY_LIMIT') ?? DEFAULT_DAILY_LIMIT,
      tokens: sums.tokens,
    }
  }

  /**
   * Estimated US$ today and this month, per model, from the tokens recorded
   * and each model's price (the store's own, or the list price).
   */
  async costs(store: Store): Promise<AssistantCosts> {
    const offered = store.assistantModels ?? []
    const period = async (since: DateTime): Promise<AssistantCostPeriod> => {
      const rows = await this.usage.byModelInStore(store.id, since)
      let total = 0
      let partial = false
      const models = rows.map((row) => {
        const cost = usageCost(row.model, row.tokens, row.cacheWrite, offered)
        if (cost === null) partial ||= row.tokens.input + row.tokens.output > 0
        else total += cost
        // `requests` here are the questions asked (an approval's continuation doesn't count).
        return { id: row.model, requests: row.questions, tokens: row.tokens, cost }
      })
      return { total, partial, models }
    }
    // One after the other: inside a transaction they share one connection.
    const today = await period(now().startOf('day'))
    const month = await period(now().startOf('month'))
    return {
      today,
      month,
      prices: offered.map((model) => ({ id: model.id, ...priceOf(model) })),
    }
  }
}
