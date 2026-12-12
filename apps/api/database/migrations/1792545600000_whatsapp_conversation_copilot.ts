import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Pipo beside a WhatsApp conversation (ADR 0030): the last summary and
 * suggested replies, kept with the message they read up to, so opening the
 * conversation again costs nothing until the customer or the store writes.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_conversations', (table) => {
      table.jsonb('copilot').nullable()
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_conversations', (table) => {
      table.dropColumn('copilot')
    })
  }
}
