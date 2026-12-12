import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Who of the team wrote the conversation's last message (ADR 0030): the
 * inbox says "Você:" only to them, and names the others.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_conversations', (table) => {
      table.uuid('last_author_id').nullable().references('id').inTable('users').onDelete('SET NULL')
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_conversations', (table) => {
      table.dropColumn('last_author_id')
    })
  }
}
