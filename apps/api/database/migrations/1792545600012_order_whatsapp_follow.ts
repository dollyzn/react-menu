import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * WhatsApp notices the customer asks for (ADR 0025 addendum): they write
 * "Quero acompanhar meu pedido" to the store's number, which opens the
 * 24-hour window; `whatsapp_followed_at` is that message's time and
 * `whatsapp_wa_id` the WhatsApp id that wrote it, where the notices go as
 * free text while the window lasts. The checkout's opt-in
 * (`whatsapp_opt_in`) is gone: no store used WhatsApp yet, so no order
 * loses notices it asked for.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('orders', (table) => {
      table.timestamp('whatsapp_followed_at', { useTz: true }).nullable()
      table.string('whatsapp_wa_id', 20).nullable()
      table.dropColumn('whatsapp_opt_in')
    })
  }

  async down() {
    this.schema.alterTable('orders', (table) => {
      table.boolean('whatsapp_opt_in').notNullable().defaultTo(false)
      table.dropColumn('whatsapp_followed_at')
      table.dropColumn('whatsapp_wa_id')
    })
  }
}
