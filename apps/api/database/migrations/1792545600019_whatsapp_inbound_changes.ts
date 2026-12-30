import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * When the customer edited or deleted a message on WhatsApp (Meta's time,
 * ADR 0030): Conversas marks it, a deleted one keeps its words for the team.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_inbound_messages', (table) => {
      table.timestamp('edited_at', { useTz: true }).nullable()
      table.timestamp('deleted_at', { useTz: true }).nullable()
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_inbound_messages', (table) => {
      table.dropColumns('edited_at', 'deleted_at')
    })
  }
}
