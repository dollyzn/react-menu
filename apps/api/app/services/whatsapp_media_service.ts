import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import WhatsAppAccount from '#models/whatsapp_account'
import type WhatsAppInboundMessage from '#models/whatsapp_inbound_message'
import WhatsAppClient, { MediaTooLargeError } from '#whatsapp/client'

/** Audios over this aren't kept (nor heard): ~8 minutes of a voice note. */
export const MAX_AUDIO_BYTES = 1_000_000
export const MAX_IMAGE_BYTES = 5_000_000
/** Customers' audios and photos are kept this long, then pruned. */
export const MEDIA_RETENTION_DAYS = 30

/** What we serve as is; anything else goes as a download, never rendered. */
const SAFE_TYPES = /^(audio\/(ogg|mpeg|mp4|aac|amr|webm)|image\/(jpeg|png|webp))(;.*)?$/

export type KeptMedia = { bytes: Buffer; mimeType: string }

/**
 * What customers send besides words (ADR 0030): their audios and photos,
 * downloaded from Meta once and kept in `whatsapp_media` for the team to
 * hear and see. Private: only the store's front of house reads them,
 * through the API, and they go after `MEDIA_RETENTION_DAYS`.
 */
@inject()
export default class WhatsAppMediaService {
  constructor(private client: WhatsAppClient) {}

  /**
   * The message's media: from here when kept, else from Meta (then kept).
   * Null when there is none or it couldn't be kept; throws
   * `MediaTooLargeError` (recorded on the row) and Meta's errors (retried by
   * the caller's job).
   */
  async bytesOf(row: WhatsAppInboundMessage): Promise<KeptMedia | null> {
    const kept = await this.#kept(row.id)
    if (kept) return kept
    if (!row.mediaId || row.mediaProblem) return null
    const account = await WhatsAppAccount.findBy('storeId', row.storeId)
    if (!account?.isUsable) return null
    const max = row.type === 'audio' ? MAX_AUDIO_BYTES : MAX_IMAGE_BYTES
    try {
      const info = await this.client.mediaInfo(account.accessToken, row.mediaId)
      if ((info.file_size ?? 0) > max) throw new MediaTooLargeError()
      const bytes = await this.client.downloadMedia(account.accessToken, info.url, max)
      const mimeType = (info.mime_type ?? (row.type === 'audio' ? 'audio/ogg' : 'image/jpeg'))
        .slice(0, 100)
        .toLowerCase()
      await db
        .insertQuery()
        .table('whatsapp_media')
        .insert({
          store_id: row.storeId,
          inbound_message_id: row.id,
          mime_type: mimeType,
          size: bytes.length,
          bytes,
          created_at: new Date(),
        })
        .onConflict('inbound_message_id')
        .ignore()
      return { bytes, mimeType }
    } catch (error) {
      if (error instanceof MediaTooLargeError) {
        row.mediaProblem = 'too_large'
        await row.save()
      }
      throw error
    }
  }

  /** A message's media for the panel, by the store and conversation (null: not kept). */
  async forMessageInStore(storeId: string, conversationId: string, messageId: number) {
    const row = await db
      .from('whatsapp_media')
      .join(
        'whatsapp_inbound_messages',
        'whatsapp_inbound_messages.id',
        'whatsapp_media.inbound_message_id'
      )
      .where('whatsapp_media.store_id', storeId)
      .where('whatsapp_inbound_messages.conversation_id', conversationId)
      .where('whatsapp_media.inbound_message_id', messageId)
      .select('whatsapp_media.bytes', 'whatsapp_media.mime_type')
      .first()
    if (!row) return null
    return {
      bytes: row.bytes as Buffer,
      mimeType: row.mime_type as string,
      safe: SAFE_TYPES.test(row.mime_type),
    }
  }

  /** Which of these messages have their media kept. */
  async keptAmong(ids: number[]) {
    if (!ids.length) return new Set<number>()
    const rows = await db
      .from('whatsapp_media')
      .whereIn('inbound_message_id', ids)
      .select('inbound_message_id')
    return new Set(rows.map((row) => Number(row.inbound_message_id)))
  }

  /** Every night: what is older than the retention goes. */
  async prune(now = DateTime.now()) {
    const cutoff = now.minus({ days: MEDIA_RETENTION_DAYS }).toJSDate()
    const deleted: unknown = await db
      .from('whatsapp_media')
      .where('created_at', '<', cutoff)
      .delete()
    return Array.isArray(deleted) ? deleted.length : Number(deleted)
  }

  async #kept(id: number): Promise<KeptMedia | null> {
    const row = await db
      .from('whatsapp_media')
      .where('inbound_message_id', id)
      .select('bytes', 'mime_type')
      .first()
    return row ? { bytes: row.bytes as Buffer, mimeType: row.mime_type as string } : null
  }
}
