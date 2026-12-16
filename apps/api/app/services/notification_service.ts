import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import type { Notification as NotificationDto } from '@react-menu/contracts'
import PushService from '#services/push_service'
import NotificationPreferenceService from '#services/notification_preference_service'
import mail from '@adonisjs/mail/services/main'
import NotificationMail from '#mails/notification_mail'
import { storeBrand } from '#mails/layout'
import NotificationRepository from '#repositories/notification_repository'
import StoreMemberRepository from '#repositories/store_member_repository'
import StoreRepository from '#repositories/store_repository'
import UserRepository from '#repositories/user_repository'
import type StoreRole from '#enums/store_role'
import type PartnerMemberRole from '#enums/partner_member_role'
import SendPushNotification from '#jobs/send_push_notification'
import { broadcastUserEvent } from '#helpers/realtime'
import {
  notificationTemplates,
  renderNotification,
  type NotificationData,
  type NotificationType,
} from '#notifications/templates'

type Recipients = {
  userIds: string[]
  /** Store the notification is about; scopes it and cascades on delete. */
  storeId?: string | null
  /**
   * false: never by e-mail, whatever the preferences (failures of the mail
   * job itself; types whose e-mail the caller sends in its own template).
   */
  email?: boolean
}

type ListOptions = {
  page?: number
  perPage?: number
  unreadOnly?: boolean
}

/** The bell's page at most (the popover asks for 30). */
const MAX_PER_PAGE = 100

@inject()
export default class NotificationService {
  constructor(
    private push: PushService,
    private preferences: NotificationPreferenceService,
    private notifications: NotificationRepository,
    private members: StoreMemberRepository,
    private stores: StoreRepository,
    private users: UserRepository
  ) {}

  /**
   * Persists one notification per recipient (the bell), delivers it in
   * realtime, and by web push and e-mail as each recipient chose
   * (NotificationPreferenceService: per type, muted stores). Delivery is
   * best effort; the stored row is the truth.
   */
  async notify<Type extends NotificationType>(
    type: Type,
    data: NotificationData<Type>,
    recipients: Recipients
  ) {
    const userIds = [...new Set(recipients.userIds)]
    if (userIds.length === 0) return []

    const rendered = renderNotification(type, data)

    const notifications = await this.notifications.createMany(
      userIds.map((userId) => ({
        userId,
        storeId: recipients.storeId ?? null,
        type,
        category: rendered.category,
        title: rendered.title,
        body: rendered.body,
        url: rendered.url ?? null,
        data: data as Record<string, unknown>,
      }))
    )

    // The bell first: realtime doesn't wait for preferences or the queue.
    for (const notification of notifications) {
      broadcastUserEvent({
        type: 'notification.created',
        userId: notification.userId,
        // The model serializes to the Notification contract (camelCase, ISO dates).
        notification: notification.serialize() as NotificationDto,
      })
    }

    const deliveries = await this.preferences.deliveries(userIds, type, recipients.storeId ?? null)
    if (recipients.email !== false) {
      await this.email(
        type,
        rendered,
        recipients.storeId ?? null,
        [...deliveries].filter(([, delivery]) => delivery.email).map(([userId]) => userId)
      )
    }

    for (const notification of notifications) {
      // Off the request, retried by the queue; the stored row is the truth.
      if (this.push.isEnabled && deliveries.get(notification.userId)?.push) {
        await SendPushNotification.dispatch({
          userId: notification.userId,
          message: {
            title: notification.title,
            body: notification.body,
            url: notification.url,
            tag: notification.id,
          },
        })
          .run()
          .catch((error) => logger.error({ err: error }, 'could not queue web push'))
      }
    }

    return notifications
  }

  /** Queues the e-mail version for the people who chose it. */
  private async email(
    type: NotificationType,
    rendered: ReturnType<typeof renderNotification>,
    storeId: string | null,
    userIds: string[]
  ) {
    if (userIds.length === 0) return
    const users = await this.users.findMany(userIds)
    // A store deleted meanwhile: the platform's look.
    const stores = storeId ? await this.stores.findMany([storeId]) : null
    const store = (storeId && stores?.get(storeId)) || null
    await Promise.all(
      [...users.values()].map((user) =>
        mail
          .sendLater(
            new NotificationMail(
              { email: user.email, name: user.name },
              {
                label: notificationTemplates[type].label,
                title: rendered.title,
                body: rendered.body,
                url: rendered.url ?? null,
                brand: store ? storeBrand(store) : null,
              }
            )
          )
          .catch((error) => logger.error({ err: error }, 'could not queue a notification e-mail'))
      )
    )
  }

  /**
   * Notifies every member of a store, optionally skipping the actor.
   * Partners (ADR 0024) only when `roles` names them: the store's news isn't theirs.
   */
  async notifyStoreMembers<Type extends NotificationType>(
    storeId: string,
    type: Type,
    data: NotificationData<Type>,
    options: { exceptUserId?: string; roles?: StoreRole[] } = {}
  ) {
    const userIds = await this.members.memberIdsInStore(storeId, options)
    return await this.notify(type, data, { userIds, storeId })
  }

  /** Notifies the people of one partner (ADR 0024). */
  async notifyPartnerMembers<Type extends NotificationType>(
    storeId: string,
    partnerId: string,
    type: Type,
    data: NotificationData<Type>,
    options: { exceptUserId?: string; partnerRole?: PartnerMemberRole } = {}
  ) {
    const userIds = await this.members.partnerMemberIdsInStore(storeId, partnerId, options)
    return await this.notify(type, data, { userIds, storeId })
  }

  /** Platform admins (super users), e.g. for background job failures. */
  async notifySuperUsers<Type extends NotificationType>(
    type: Type,
    data: NotificationData<Type>,
    options: { email?: boolean } = {}
  ) {
    const userIds = await this.members.superUserIds()
    return await this.notify(type, data, { userIds, ...options })
  }

  /**
   * A platform announcement from a super user (the panel's "Enviar aviso"):
   * everyone who works in a store, by their preferences. How many it reached.
   */
  async announce(data: NotificationData<'system.announcement'>) {
    const userIds = await this.members.announcementAudience()
    await this.notify('system.announcement', data, { userIds })
    return userIds.length
  }

  /** How many people an announcement would reach now. */
  async announcementAudience() {
    const audience = await this.members.announcementAudience()
    return audience.length
  }

  async list(userId: string, { page = 1, perPage = 20, unreadOnly = false }: ListOptions = {}) {
    const notifications = await this.notifications.paginateForUser(
      userId,
      page,
      Math.min(perPage, MAX_PER_PAGE),
      unreadOnly
    )
    const unreadCount = await this.notifications.unreadCountForUser(userId)
    return { notifications, unreadCount }
  }

  async markAsRead(userId: string, id: string) {
    return await this.notifications.markReadForUser(userId, id)
  }

  async markAllAsRead(userId: string) {
    await this.notifications.markAllReadForUser(userId)
  }

  async remove(userId: string, id: string) {
    await this.notifications.deleteForUser(userId, id)
  }

  async clear(userId: string) {
    await this.notifications.clearForUser(userId)
  }
}
