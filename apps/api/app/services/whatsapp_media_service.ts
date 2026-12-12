import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import WhatsAppAccount from '#models/whatsapp_account'
import type WhatsAppInboundMessage from '#models/whatsapp_inbound_message'
import WhatsAppMediaRepository, { type KeptMedia } from '#repositories/whatsapp_media_repository'
import WhatsAppClient, { MediaTooLargeError } from '#whatsapp/client'

/** Audios over this aren't kept (nor heard): ~8 minutes of a voice note. */
export const MAX_AUDIO_BYTES = 1_000_000
export const MAX_IMAGE_BYTES = 5_000_000
/** Customers' audios and photos are kept this long, then pruned. */
import { MEDIA_RETENTION_DAYS } from '#attendant/media_state'

export { MEDIA_RETENTION_DAYS }

/**
 * What a person of the store may send from Conversas, by extension: photos
 * WhatsApp shows as photos (JPEG, PNG: 5 MB at Meta) and common documents
 * (our 10 MB, well under Meta's 100), only the types Meta's Cloud API takes
 * (no CSV). The type comes from here, never from the browser.
 */
export const ATTACHMENT_TYPES: Record<string, { mimeType: string; kind: 'image' | 'document' }> = {
  jpg: { mimeType: 'image/jpeg', kind: 'image' },
  jpeg: { mimeType: 'image/jpeg', kind: 'image' },
  png: { mimeType: 'image/png', kind: 'image' },
  pdf: { mimeType: 'application/pdf', kind: 'document' },
  txt: { mimeType: 'text/plain', kind: 'document' },
  doc: { mimeType: 'application/msword', kind: 'document' },
  docx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    kind: 'document',
  },
  xls: { mimeType: 'application/vnd.ms-excel', kind: 'document' },
  xlsx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    kind: 'document',
  },
  ppt: { mimeType: 'application/vnd.ms-powerpoint', kind: 'document' },
  pptx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    kind: 'document',
  },
}
export const MAX_DOCUMENT_BYTES = 10_000_000

/** What we serve as is; anything else goes as a download, never rendered. */
const SAFE_TYPES = /^(audio\/(ogg|mpeg|mp4|aac|amr|webm)|image\/(jpeg|png|webp))(;.*)?$/

export type { KeptMedia }

/**
 * What customers send besides words (ADR 0030): their audios and photos,
 * downloaded from Meta once and kept in `whatsapp_media` for the team to
 * hear and see. Private: only the store's front of house reads them,
 * through the API, and they go after `MEDIA_RETENTION_DAYS`.
 */
@inject()
export default class WhatsAppMediaService {
  constructor(
    private client: WhatsAppClient,
    private repository: WhatsAppMediaRepository
  ) {}

  /**
   * The message's media: from here when kept, else from Meta (then kept).
   * Null when there is none or it couldn't be kept; throws
   * `MediaTooLargeError` (recorded on the row) and Meta's errors (retried by
   * the caller's job).
   */
  async bytesOf(row: WhatsAppInboundMessage): Promise<KeptMedia | null> {
    const kept = await this.repository.findForMessageInStore(row.storeId, row.id)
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
      await this.repository.insert({ storeId: row.storeId, inboundId: row.id, mimeType, bytes })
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
    const media = await this.repository.findInConversationInStore(
      storeId,
      conversationId,
      messageId
    )
    if (!media) return null
    return { ...media, safe: SAFE_TYPES.test(media.mimeType) }
  }

  /** Which of the store's messages have their media kept. */
  async keptAmong(storeId: string, ids: number[]) {
    return await this.repository.keptAmongInStore(storeId, ids)
  }

  /** Uploads a file to the number's media (for `sendMedia`): its id at Meta. */
  async upload(
    account: WhatsAppAccount,
    file: { bytes: Buffer; mimeType: string; filename: string }
  ) {
    return await this.client.uploadMedia(account.accessToken, account.phoneNumberId, file)
  }

  /** Our copy of a file a person of the store sent (Meta keeps its own 30 days). */
  async keepAttachment(file: {
    storeId: string
    messageId: string
    mimeType: string
    filename: string
    bytes: Buffer
  }) {
    await this.repository.insertAttachment(file)
  }

  /** A file the store sent, for the panel (null: not kept, or another store's). */
  async attachmentInStore(storeId: string, conversationId: string, messageId: string) {
    const file = await this.repository.findAttachmentInConversationInStore(
      storeId,
      conversationId,
      messageId
    )
    if (!file) return null
    return { ...file, safe: SAFE_TYPES.test(file.mimeType) }
  }

  /** Which of the store's messages still have their file. */
  async attachmentsAmong(storeId: string, messageIds: string[]) {
    return await this.repository.attachmentsAmongInStore(storeId, messageIds)
  }

  /** Every night: what is older than the retention goes. */
  async prune(now = DateTime.now()) {
    return await this.repository.deleteOlderThanAcrossStores(
      now.minus({ days: MEDIA_RETENTION_DAYS }).toJSDate()
    )
  }
}
