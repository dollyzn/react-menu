import { inject } from '@adonisjs/core'
import mail from '@adonisjs/mail/services/main'
import logger from '@adonisjs/core/services/logger'
import type { DateTime } from 'luxon'
import StoreRole from '#enums/store_role'
import { UserStatusEnum } from '#enums/user_status'
import DailySummaryMail, { type StoreSummary } from '#mails/daily_summary_mail'
import IngredientRepository from '#repositories/ingredient_repository'
import NotificationPreferenceRepository from '#repositories/notification_preference_repository'
import StoreMemberRepository from '#repositories/store_member_repository'
import UserRepository from '#repositories/user_repository'
import ReportService from '#services/report_service'

/** Ingredients listed as low in each store's summary. */
const LOW_STOCK_LISTED = 8

/**
 * The managers' daily summary e-mail: yesterday's numbers of each store
 * they manage and didn't mute, at the hour they chose, once a day.
 */
@inject()
export default class DailySummaryService {
  constructor(
    private preferences: NotificationPreferenceRepository,
    private members: StoreMemberRepository,
    private users: UserRepository,
    private ingredients: IngredientRepository,
    private reports: ReportService
  ) {}

  /**
   * Queues the summaries due at `now` (business time): the people whose
   * hour has come and who haven't had today's yet. An hour missed (API
   * down, a failed run) is caught up on the next run that day. How many went.
   */
  async sendDue(now: DateTime) {
    const today = now.toISODate()!
    const yesterday = now.minus({ days: 1 })
    const due = await this.preferences.summariesDue(now)
    if (due.length === 0) return 0

    const users = await this.users.findMany(due.map((preference) => preference.userId))
    // A store's numbers are the same for each of its managers: once per run.
    const byStore = new Map<string, Promise<StoreSummary>>()
    const summarize = (store: { id: string; name: string }) => {
      let summary = byStore.get(store.id)
      if (!summary) {
        summary = this.storeSummary(store, yesterday.toISODate()!)
        byStore.set(store.id, summary)
      }
      return summary
    }

    let sent = 0
    for (const preference of due) {
      const user = users.get(preference.userId)
      if (!user || user.status !== UserStatusEnum.ACTIVE) continue
      // One person's failure doesn't cost the others theirs.
      try {
        const muted = new Set(preference.mutedStoreIds)
        const managed = await this.members.storesOfUser(user.id, StoreRole.MANAGER)
        const stores = managed.filter((store) => !muted.has(store.id))
        if (stores.length === 0) continue

        // One at a time: parallel queries on one connection trip pg (in a transaction).
        const summaries: StoreSummary[] = []
        for (const store of stores) summaries.push(await summarize(store))
        await mail.sendLater(
          new DailySummaryMail(
            { email: user.email, name: user.name },
            { dateLabel: `ontem (${yesterday.toFormat('dd/MM')})`, stores: summaries }
          )
        )
        await this.preferences.markSummarySent(preference, today)
        sent++
      } catch (error) {
        // A failed store summary isn't reused for the next person.
        byStore.clear()
        logger.error({ err: error, userId: user.id }, 'could not send a daily summary')
      }
    }
    if (sent) logger.info({ sent }, 'daily summaries queued')
    return sent
  }

  private async storeSummary(store: { id: string; name: string }, day: string) {
    const report = await this.reports.sales(store.id, { from: day, to: day })
    return {
      storeId: store.id,
      storeName: store.name,
      revenue: report.summary.revenue,
      orders: report.summary.orders,
      averageTicket: report.summary.averageTicket,
      cancelled: report.summary.cancelled.orders,
      previousRevenue: report.summary.previous?.revenue ?? null,
      topItems: report.items
        .slice(0, 3)
        .map((item) => ({ name: item.name, quantity: item.quantity })),
      lowStock: await this.ingredients.lowStockNamesInStore(store.id, LOW_STOCK_LISTED),
    } satisfies StoreSummary
  }
}
