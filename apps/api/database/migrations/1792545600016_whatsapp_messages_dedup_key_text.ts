import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * `whatsapp_messages.dedup_key` was varchar(120), but keys carry Meta's
 * message ids (`follow:<wamid>:<order>`, `chat:<wamid>:…`), whose length
 * Meta doesn't fix: a long one made the insert fail, the webhook answer
 * 500 and Meta deliver the message again and again. Text: no limit; the
 * unique index stays.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_messages', (table) => {
      table.text('dedup_key').notNullable().alter()
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_messages', (table) => {
      table.string('dedup_key', 120).notNullable().alter()
    })
  }
}
