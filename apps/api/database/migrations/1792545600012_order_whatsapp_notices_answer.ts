import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * WhatsApp notices, asked first (ADR 0025 addendum): the "received" notice
 * asks whether the customer wants the others (Sim / Não). `asked`: the
 * question went, nothing more until "Sim"; `yes`/`no`: their answer, at
 * `whatsapp_answered_at` (which also opens the 24-hour window: the later
 * notices go as free text). Null: the order was never asked (the store's
 * question template wasn't approved yet), every notice goes as before.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('orders', (table) => {
      table.string('whatsapp_notices', 5).nullable()
      table.timestamp('whatsapp_answered_at', { useTz: true }).nullable()
    })
    this.schema.raw(
      `ALTER TABLE orders ADD CONSTRAINT orders_whatsapp_notices_check CHECK (
        whatsapp_notices IS NULL OR whatsapp_notices IN ('asked', 'yes', 'no')
      )`
    )
  }

  async down() {
    this.schema.raw('ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_whatsapp_notices_check')
    this.schema.alterTable('orders', (table) => {
      table.dropColumn('whatsapp_answered_at')
      table.dropColumn('whatsapp_notices')
    })
  }
}
