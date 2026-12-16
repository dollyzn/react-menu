import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import NotificationPreference from '#models/notification_preference'
import type { ChannelChoices } from '#notifications/preferences'

/** People's notification choices (`notification_preferences`, one row per person, created on first save). */
export default class NotificationPreferenceRepository {
  async findForUser(userId: string) {
    return await NotificationPreference.findBy('userId', userId)
  }

  /** The saved choices of these people, by person (those who never saved are missing). */
  async forUsers(userIds: string[]) {
    if (userIds.length === 0) return new Map<string, NotificationPreference>()
    const rows = await NotificationPreference.query().whereIn('userId', userIds)
    return new Map(rows.map((row) => [row.userId, row]))
  }

  /**
   * Saves the person's whole choice. The row is created once even when two
   * saves arrive together (the switches save on every change); the last wins.
   */
  async saveForUser(
    userId: string,
    values: {
      channels: ChannelChoices
      mutedStoreIds: string[]
      dailySummary: boolean
      dailySummaryHour: number
    }
  ) {
    const now = new Date()
    await db
      .table('notification_preferences')
      .insert({ user_id: userId, created_at: now, updated_at: now })
      .onConflict('user_id')
      .ignore()
    const preference = await NotificationPreference.findByOrFail('userId', userId)
    preference.merge(values)
    await preference.save()
  }

  /** People whose daily summary is due at `now` (their hour has come, none sent today). */
  async summariesDue(now: DateTime) {
    return await NotificationPreference.query()
      .where('dailySummary', true)
      .where('dailySummaryHour', '<=', now.hour)
      .where((query) =>
        query.whereNull('dailySummarySentOn').orWhere('dailySummarySentOn', '<', now.toISODate()!)
      )
      .orderBy('id')
  }

  /** `day`: the business date it went out ("2026-12-16"). */
  async markSummarySent(preference: NotificationPreference, day: string) {
    preference.dailySummarySentOn = DateTime.fromISO(day)
    await preference.save()
  }
}
