import { inject } from '@adonisjs/core'
import type { NotificationPreferences, NotificationPreferencesInput } from '@react-menu/contracts'
import StoreRole from '#enums/store_role'
import type User from '#models/user'
import NotificationPreferenceRepository from '#repositories/notification_preference_repository'
import StoreMemberRepository from '#repositories/store_member_repository'
import {
  channelsFor,
  choicesToKeep,
  deliveryFor,
  mutedToKeep,
  type Delivery,
} from '#notifications/preferences'
import { notificationTemplates, type NotificationType } from '#notifications/templates'

export type { Delivery } from '#notifications/preferences'

const types = Object.entries(notificationTemplates) as [
  NotificationType,
  (typeof notificationTemplates)[NotificationType],
][]

/** The daily summary's hour before the person picks one. */
const SUMMARY_HOUR = 8

/**
 * Each person's notification choices (the rules in `#notifications/preferences`):
 * push and e-mail per type (the bell always records everything), stores
 * muted entirely, and the daily summary for the stores they manage.
 */
@inject()
export default class NotificationPreferenceService {
  constructor(
    private preferences: NotificationPreferenceRepository,
    private members: StoreMemberRepository
  ) {}

  /** The types a person can receive: platform alerts only for super users. */
  private typesFor(user: Pick<User, 'superUser'>) {
    return types.filter(([, template]) => template.audience === 'staff' || user.superUser)
  }

  async forUser(user: User): Promise<NotificationPreferences> {
    const saved = await this.preferences.findForUser(user.id)
    const stores = await this.members.storesOfUser(user.id)
    const muted = new Set(saved?.mutedStoreIds ?? [])
    return {
      types: this.typesFor(user).map(([type, template]) => ({
        type,
        category: template.category,
        label: template.label,
        description: template.description,
        ...channelsFor(saved, type, template),
      })),
      stores: stores.map((store) => ({
        id: store.id,
        name: store.name,
        muted: muted.has(store.id),
      })),
      dailySummary: {
        // For the stores they manage.
        available: stores.some((store) => store.role === StoreRole.MANAGER),
        enabled: saved?.dailySummary ?? false,
        hour: saved?.dailySummaryHour ?? SUMMARY_HOUR,
      },
    }
  }

  async update(user: User, input: NotificationPreferencesInput) {
    const stores = await this.members.storesOfUser(user.id)
    await this.preferences.saveForUser(user.id, {
      channels: choicesToKeep(input.channels, new Map(this.typesFor(user))),
      mutedStoreIds: mutedToKeep(input.mutedStoreIds, new Set(stores.map((store) => store.id))),
      dailySummary: input.dailySummary.enabled,
      dailySummaryHour: input.dailySummary.hour,
    })
    return await this.forUser(user)
  }

  /** How a notification reaches each recipient besides the bell. */
  async deliveries(userIds: string[], type: NotificationType, storeId: string | null) {
    const template = notificationTemplates[type]
    const saved = await this.preferences.forUsers(userIds)
    const result = new Map<string, Delivery>()
    for (const userId of userIds) {
      result.set(userId, deliveryFor(saved.get(userId) ?? null, type, template, storeId))
    }
    return result
  }
}
