import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * When we received the customer's last new message (ADR 0030): unread
 * compares it with `seen_at`, both our clock. `last_inbound_at` is Meta's
 * timestamp (when the customer wrote: the 24-hour window), which can be
 * earlier than a message's arrival (sent offline, delivered again).
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_conversations', (table) => {
      table.timestamp('last_received_at').nullable()
    })
    this.defer(async (db) => {
      await db.rawQuery('update whatsapp_conversations set last_received_at = last_inbound_at')
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_conversations', (table) => {
      table.dropColumn('last_received_at')
    })
  }
}
