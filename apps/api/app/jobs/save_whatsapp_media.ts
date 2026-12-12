import { inject } from '@adonisjs/core'
import { exponentialBackoff } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'
import AppJob from '#jobs/app_job'
import WhatsAppConversationRepository from '#repositories/whatsapp_conversation_repository'
import WhatsAppAttendantService from '#services/whatsapp_attendant_service'
import WhatsAppMediaService from '#services/whatsapp_media_service'
import { MediaTooLargeError } from '#whatsapp/client'

/** `storeId` is missing only in jobs queued before it was added. */
type Payload = { storeId?: string; inboundId: number }

/**
 * Keeps a customer's audio or photo that no turn will read (a person has
 * the conversation, ADR 0030), and transcribes the audio, so the team
 * hears it and reads it too. The bot's turns keep their own as they read them.
 */
@inject()
export default class SaveWhatsAppMedia extends AppJob<Payload> {
  static options: JobOptions = {
    maxRetries: 3,
    retry: { backoff: exponentialBackoff({ baseDelay: '10s', maxDelay: '2m' }) },
  }

  constructor(
    private media: WhatsAppMediaService,
    private attendant: WhatsAppAttendantService,
    private conversations: WhatsAppConversationRepository
  ) {
    super()
  }

  static async forMessage(storeId: string, inboundId: number) {
    await SaveWhatsAppMedia.dispatch({ storeId, inboundId }).dedup({
      id: String(inboundId),
      ttl: '1h',
    })
  }

  async execute() {
    const storeId = await this.storeId()
    const row = storeId
      ? await this.conversations.inboundInStore(storeId, this.payload.inboundId)
      : null
    if (!row) return
    try {
      await this.media.bytesOf(row)
      if (row.type === 'audio' && row.text === null) await this.attendant.hearForTeam(row)
    } catch (error) {
      if (!(error instanceof MediaTooLargeError)) throw error
    }
    // Persisted: the panels read it again (rule 4).
    await this.attendant.mediaChanged(row)
  }

  /** A customer's media is nice to have, not worth an e-mail to the admins. */
  protected notifyFailureByEmail = false

  async failed(error: Error) {
    const storeId = await this.storeId()
    if (storeId) {
      await this.conversations.mediaFailedInStore(storeId, this.payload.inboundId)
      const row = await this.conversations.inboundInStore(storeId, this.payload.inboundId)
      if (row) await this.attendant.mediaChanged(row)
    }
    await super.failed(error)
  }

  private async storeId() {
    return this.payload.storeId ?? (await this.conversations.storeOfInbound(this.payload.inboundId))
  }
}
