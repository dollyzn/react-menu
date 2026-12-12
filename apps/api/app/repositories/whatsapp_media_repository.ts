import db from '@adonisjs/lucid/services/db'

export type KeptMedia = { bytes: Buffer; mimeType: string }

/**
 * Customers' audios and photos kept for the team (`whatsapp_media`, ADR
 * 0030): read only through the store. The nightly prune is the one query
 * across stores, and says so.
 */
export default class WhatsAppMediaRepository {
  async findForMessageInStore(storeId: string, inboundId: number): Promise<KeptMedia | null> {
    const row = await db
      .from('whatsapp_media')
      .where('store_id', storeId)
      .where('inbound_message_id', inboundId)
      .select('bytes', 'mime_type')
      .first()
    return row ? { bytes: row.bytes as Buffer, mimeType: row.mime_type as string } : null
  }

  /** A message's media for the panel, by the store and its conversation. */
  async findInConversationInStore(
    storeId: string,
    conversationId: string,
    inboundId: number
  ): Promise<KeptMedia | null> {
    const row = await db
      .from('whatsapp_media')
      .join(
        'whatsapp_inbound_messages',
        'whatsapp_inbound_messages.id',
        'whatsapp_media.inbound_message_id'
      )
      .where('whatsapp_media.store_id', storeId)
      .where('whatsapp_inbound_messages.store_id', storeId)
      .where('whatsapp_inbound_messages.conversation_id', conversationId)
      .where('whatsapp_media.inbound_message_id', inboundId)
      .select('whatsapp_media.bytes', 'whatsapp_media.mime_type')
      .first()
    return row ? { bytes: row.bytes as Buffer, mimeType: row.mime_type as string } : null
  }

  /** Which of these messages of the store have their media kept. */
  async keptAmongInStore(storeId: string, inboundIds: number[]) {
    if (!inboundIds.length) return new Set<number>()
    const rows = await db
      .from('whatsapp_media')
      .where('store_id', storeId)
      .whereIn('inbound_message_id', inboundIds)
      .select('inbound_message_id')
    return new Set(rows.map((row) => Number(row.inbound_message_id)))
  }

  /** Kept once per message: a second download of the same one is dropped. */
  async insert(media: { storeId: string; inboundId: number; mimeType: string; bytes: Buffer }) {
    await db
      .insertQuery()
      .table('whatsapp_media')
      .insert({
        store_id: media.storeId,
        inbound_message_id: media.inboundId,
        mime_type: media.mimeType,
        size: media.bytes.length,
        bytes: media.bytes,
        created_at: new Date(),
      })
      .onConflict('inbound_message_id')
      .ignore()
  }

  /** The nightly prune, every store at once: how many went. */
  async deleteOlderThanAcrossStores(cutoff: Date) {
    const deleted: unknown = await db
      .from('whatsapp_media')
      .where('created_at', '<', cutoff)
      .delete()
    return Array.isArray(deleted) ? deleted.length : Number(deleted)
  }
}
