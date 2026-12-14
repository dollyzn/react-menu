import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import redis from '@adonisjs/redis/services/main'
import type { JobOptions } from '@adonisjs/queue/types'
import { DateTime } from 'luxon'
import AppJob from '#jobs/app_job'
import { broadcastMenuChanged } from '#helpers/realtime'
import PromotionService from '#services/promotion_service'

/** Where the last check stopped (a missed minute is covered by the next one). */
const CHECKED_AT = 'promotions:windows:checked-at'
/** A worker down for longer doesn't announce stale turns. */
const MAX_LOOKBACK_MINUTES = 15

/**
 * Every minute (start/scheduler.ts): a promotion that started or stopped
 * since the last check broadcasts `menu.changed` to its store (ADR 0029), so
 * the menu and the POS show the new prices at once instead of on their
 * next read. A hint only: orders are priced by the API anyway.
 */
export default class AnnouncePromotionWindows extends AppJob<Record<string, never>> {
  static options: JobOptions = { maxRetries: 0 }

  async execute() {
    const now = DateTime.now()
    const last = await redis.get(CHECKED_AT)
    const earliest = now.minus({ minutes: MAX_LOOKBACK_MINUTES })
    const parsed = last ? DateTime.fromISO(last) : null
    const from =
      parsed?.isValid && parsed > earliest && parsed < now ? parsed : now.minus({ minutes: 1 })
    const promotions = await app.container.make(PromotionService)
    for (const storeId of await promotions.storesWithTurnedWindows(from, now)) {
      broadcastMenuChanged(storeId)
    }
    await redis.set(CHECKED_AT, now.toISO()!, 'EX', 3600)
  }

  /**
   * A hint that runs every minute: a lasting failure (the database or Redis
   * down) is logged, never a notice to the super users each minute. The
   * next run covers what this one missed.
   */
  async failed(error: Error) {
    logger.warn({ err: error }, 'could not announce promotion windows')
  }
}
