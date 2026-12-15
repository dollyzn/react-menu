import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * WhatsApp notices the customer asks for (ADR 0025 addendum): they write
 * "Quero acompanhar meu pedido" to the store's number, which opens the
 * 24-hour window; `whatsapp_followed_at` is that message's time and
 * `whatsapp_wa_id` the WhatsApp id that wrote it, where the notices go as
 * free text while the window lasts. The checkout's opt-in
 * (`whatsapp_opt_in`) is no longer read or written; it is dropped in a later
 * release, so an API still running the previous code while this one starts
 * keeps placing orders.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('orders', (table) => {
      table.timestamp('whatsapp_followed_at', { useTz: true }).nullable()
      table.string('whatsapp_wa_id', 20).nullable()
    })
  }

  async down() {
    this.schema.alterTable('orders', (table) => {
      table.dropColumn('whatsapp_followed_at')
      table.dropColumn('whatsapp_wa_id')
    })
  }
}
