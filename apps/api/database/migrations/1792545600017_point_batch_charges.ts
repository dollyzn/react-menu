import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * One card machine charge for several "pagar depois" orders (ADR 0031): the
 * attempt has no order of its own (`payments.order_id` null) and
 * `payment_orders` says which orders it pays and how much of it is each
 * one's. Each order gets its own receipt, so a payment may have several.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('payment_orders', (table) => {
      table.increments('id')
      table
        .uuid('payment_id')
        .notNullable()
        .references('id')
        .inTable('payments')
        .onDelete('CASCADE')
      table.uuid('order_id').notNullable().references('id').inTable('orders').onDelete('CASCADE')
      table.decimal('amount', 10, 2).notNullable()
      table.unique(['payment_id', 'order_id'])
      table.index(['order_id'])
    })
    this.schema.alterTable('payments', (table) => table.setNullable('order_id'))
    this.schema.alterTable('order_receipts', (table) => {
      table.dropUnique(['payment_id'])
      table.unique(['payment_id', 'order_id'])
    })
  }

  /** The receipts stay (their `payment_id` becomes null); the charges themselves are lost. */
  async down() {
    this.schema.raw('DELETE FROM payments WHERE order_id IS NULL')
    this.schema.alterTable('order_receipts', (table) => {
      table.dropUnique(['payment_id', 'order_id'])
      table.unique(['payment_id'])
    })
    this.schema.alterTable('payments', (table) => table.dropNullable('order_id'))
    this.schema.dropTable('payment_orders')
  }
}
