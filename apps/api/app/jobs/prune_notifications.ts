import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import type { JobOptions } from '@adonisjs/queue/types'
import AppJob from '#jobs/app_job'
import NotificationRepository from '#repositories/notification_repository'

/** How long the bell keeps a notification, read or not. */
export const NOTIFICATION_RETENTION_DAYS = 90

/** Every night (start/scheduler.ts): the bell's notifications older than 90 days go. */
@inject()
export default class PruneNotifications extends AppJob<Record<string, never>> {
  static options: JobOptions = { maxRetries: 2 }

  constructor(private notifications: NotificationRepository) {
    super()
  }

  async execute() {
    const pruned = await this.notifications.deleteOlderThan(
      DateTime.now().minus({ days: NOTIFICATION_RETENTION_DAYS })
    )
    if (pruned > 0) logger.info({ pruned }, 'old notifications deleted')
  }
}
