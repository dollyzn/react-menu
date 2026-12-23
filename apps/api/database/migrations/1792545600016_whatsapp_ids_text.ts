import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Meta's message ids (wamid) have no fixed length, but the columns holding
 * them had limits: `whatsapp_messages.dedup_key` (120; keys carry the id,
 * `follow:<wamid>:<order>`, `chat:<wamid>:…`) made a long one fail the
 * insert, the webhook answer 500 and Meta deliver the message again and
 * again. Text, with no limit; the unique indexes stay.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_messages', (table) => {
      table.text('dedup_key').notNullable().alter()
      table.text('wamid').nullable().alter()
    })
    this.schema.alterTable('whatsapp_inbound_messages', (table) => {
      table.text('wamid').notNullable().alter()
      table.text('reply_to_wamid').nullable().alter()
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_messages', (table) => {
      table.string('dedup_key', 120).notNullable().alter()
      table.string('wamid', 128).nullable().alter()
    })
    this.schema.alterTable('whatsapp_inbound_messages', (table) => {
      table.string('wamid', 200).notNullable().alter()
      table.string('reply_to_wamid', 255).nullable().alter()
    })
  }
}
