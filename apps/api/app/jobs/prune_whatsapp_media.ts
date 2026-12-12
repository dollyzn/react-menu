import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import type { JobOptions } from '@adonisjs/queue/types'
import AppJob from '#jobs/app_job'
import WhatsAppMediaService, { MEDIA_RETENTION_DAYS } from '#services/whatsapp_media_service'

/**
 * Every night (start/scheduler.ts): customers' audios and photos kept for
 * the team (ADR 0030) go after MEDIA_RETENTION_DAYS; the transcripts stay.
 */
export default class PruneWhatsAppMedia extends AppJob<Record<string, never>> {
  static options: JobOptions = { maxRetries: 2 }

  async execute() {
    const media = await app.container.make(WhatsAppMediaService)
    const pruned = await media.prune()
    if (pruned > 0) logger.info({ pruned, days: MEDIA_RETENTION_DAYS }, 'WhatsApp media dropped')
  }
}
