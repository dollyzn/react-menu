import { DateTime } from 'luxon'
import Notification from '#models/notification'

type NewNotification = Pick<
  Notification,
  'userId' | 'storeId' | 'type' | 'category' | 'title' | 'body' | 'url' | 'data'
>

/**
 * The bell's notifications. Each one belongs to one person: every read and
 * change is by its owner (`...ForUser`), never by id alone.
 */
export default class NotificationRepository {
  async createMany(rows: NewNotification[]) {
    return await Notification.createMany(rows)
  }

  async paginateForUser(userId: string, page: number, perPage: number, unreadOnly = false) {
    return await Notification.query()
      .where('userId', userId)
      .if(unreadOnly, (query) => query.whereNull('readAt'))
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .paginate(page, perPage)
  }

  async unreadCountForUser(userId: string) {
    const [row] = await Notification.query()
      .where('userId', userId)
      .whereNull('readAt')
      .count('* as total')
    return Number(row.$extras.total)
  }

  /** One of the person's notifications, read now (once: reading it again keeps the first time). */
  async markReadForUser(userId: string, id: string) {
    const notification = await Notification.query().where({ id, userId }).firstOrFail()
    if (!notification.readAt) {
      notification.readAt = DateTime.now()
      await notification.save()
    }
    return notification
  }

  async markAllReadForUser(userId: string) {
    await Notification.query()
      .where('userId', userId)
      .whereNull('readAt')
      .update({ readAt: DateTime.now().toJSDate() })
  }

  async deleteForUser(userId: string, id: string) {
    const notification = await Notification.query().where({ id, userId }).firstOrFail()
    await notification.delete()
  }

  async clearForUser(userId: string) {
    await Notification.query().where('userId', userId).delete()
  }

  /** Everyone's notifications created before `before` (the retention); how many went. */
  async deleteOlderThan(before: DateTime) {
    const deleted = await Notification.query().where('createdAt', '<', before.toJSDate()).delete()
    return Number(Array.isArray(deleted) ? deleted[0] : deleted) || 0
  }
}
