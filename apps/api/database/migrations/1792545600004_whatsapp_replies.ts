import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Replies to a message (ADR 0030 addendum): the wamid a customer's message
 * quotes (`context.id`), ours or theirs. The team's quotes live in the
 * message's content (`replyTo`).
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_inbound_messages', (table) => {
      table.string('reply_to_wamid', 255).nullable()
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_inbound_messages', (table) => {
      table.dropColumn('reply_to_wamid')
    })
  }
}
