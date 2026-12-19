import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Conversas (ADR 0030): the team archives a conversation to take it off
 * the inbox (the customer's next message brings it back), and
 * `waiting_since` is the customer's first message nobody of the team
 * answered while a person has the conversation ("Esperando").
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_conversations', (table) => {
      table.timestamp('archived_at', { useTz: true }).nullable()
      table.timestamp('waiting_since', { useTz: true }).nullable()
    })
    // Those a person has now whose last message isn't the team's: waiting since then.
    this.defer(async (db) => {
      await db.rawQuery(
        `update whatsapp_conversations set waiting_since = last_inbound_at
          where state = 'human' and human_until > now() and coalesce(last_from, 'customer') <> 'staff'`
      )
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_conversations', (table) => {
      table.dropColumn('archived_at')
      table.dropColumn('waiting_since')
    })
  }
}
