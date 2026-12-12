import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * When the customer wrote each message (Meta's timestamp; `created_at` is
 * when it reached us): a message the store sends from its phone is the
 * app's own greeting when it follows one of them within seconds (ADR 0030).
 * Older rows have none.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_inbound_messages', (table) => {
      table.timestamp('sent_at', { useTz: true }).nullable()
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_inbound_messages', (table) => {
      table.dropColumn('sent_at')
    })
  }
}
