import logger from '@adonisjs/core/services/logger'
import { exponentialBackoff } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'
import AppJob from '#jobs/app_job'
import { updateGeoIpDatabase } from '#security/geoip'

/**
 * Keeps the GeoIP country database current (ADR 0028): monthly, and once at
 * start-up while there is none (start/scheduler.ts). The worker writes the
 * file; the API reads it from the shared volume.
 */
export default class UpdateGeoIpDatabase extends AppJob<Record<string, never>> {
  static options: JobOptions = {
    maxRetries: 4,
    retry: { backoff: exponentialBackoff({ baseDelay: '10m', maxDelay: '6h' }) },
  }

  async execute() {
    const month = await updateGeoIpDatabase()
    logger.info({ month }, 'GeoIP database updated')
  }
}
