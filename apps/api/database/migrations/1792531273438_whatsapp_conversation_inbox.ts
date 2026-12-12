import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * WhatsApp attendant's inbox (ADR 0030):
 * - `whatsapp_accounts.menu_image_*`: the menu's picture uploaded to Meta
 *   (its media id lasts 30 days), reused while the picture is the same.
 * - `whatsapp_messages.conversation_id` / `sent_by_id`: replies belong to
 *   their conversation; a person's replies say who sent them.
 * - `whatsapp_conversations.last_*` / `seen_at`: the inbox's order, preview
 *   and unread mark.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_accounts', (table) => {
      table.string('menu_image_media_id', 100).nullable()
      /** SHA-256 of the uploaded picture. */
      table.string('menu_image_hash', 64).nullable()
      table.timestamp('menu_image_uploaded_at', { useTz: true }).nullable()
      /** Last time the picture was rendered and compared. */
      table.timestamp('menu_image_checked_at', { useTz: true }).nullable()
    })

    this.schema.alterTable('whatsapp_messages', (table) => {
      table
        .uuid('conversation_id')
        .nullable()
        .references('id')
        .inTable('whatsapp_conversations')
        .onDelete('SET NULL')
      table.uuid('sent_by_id').nullable().references('id').inTable('users').onDelete('SET NULL')
      table.index(['conversation_id', 'created_at'])
    })

    this.schema.alterTable('whatsapp_conversations', (table) => {
      /** Any message, in or out: the inbox's order. */
      table.timestamp('last_message_at', { useTz: true }).nullable()
      /** Who wrote `last_text`: customer, bot or staff. */
      table.string('last_from', 10).nullable()
      /** Someone of the store opened it after this. */
      table.timestamp('seen_at', { useTz: true }).nullable()
      table.index(['store_id', 'last_message_at'])
    })
    this.defer(async (db) => {
      await db.rawQuery(
        "update whatsapp_conversations set last_message_at = last_inbound_at, last_from = 'customer'"
      )
      // Replies sent before the column: matched to their conversation by the phone.
      await db.rawQuery(
        `update whatsapp_messages m set conversation_id = c.id
           from whatsapp_conversations c
          where m.kind = 'chat_reply' and m.store_id = c.store_id and m.to = c.wa_id`
      )
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_conversations', (table) => {
      table.dropIndex(['store_id', 'last_message_at'])
      table.dropColumn('last_message_at')
      table.dropColumn('last_from')
      table.dropColumn('seen_at')
    })
    this.schema.alterTable('whatsapp_messages', (table) => {
      table.dropIndex(['conversation_id', 'created_at'])
      table.dropColumn('conversation_id')
      table.dropColumn('sent_by_id')
    })
    this.schema.alterTable('whatsapp_accounts', (table) => {
      table.dropColumn('menu_image_media_id')
      table.dropColumn('menu_image_hash')
      table.dropColumn('menu_image_uploaded_at')
      table.dropColumn('menu_image_checked_at')
    })
  }
}
