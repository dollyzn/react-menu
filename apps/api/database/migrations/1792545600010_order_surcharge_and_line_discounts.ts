import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Money by hand at the POS and on the board (ADR 0029 addendum):
 *
 * - A surcharge ("adicional": packaging, a service fee, something off the
 *   menu), R$ or a percent of the subtotal, added after the discounts.
 *   `orders.total` = `subtotal` − `coupon_discount` − `manual_discount` + `surcharge`.
 * - A discount on one line, kept on the line: its `total` is what it sold
 *   for (the order's `subtotal` sums them), `discount` what was taken off.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('orders', (table) => {
      table.decimal('surcharge', 10, 2).notNullable().defaultTo(0)
      table.string('surcharge_reason', 120).nullable()
      table
        .uuid('surcharge_by_id')
        .nullable()
        .references('id')
        .inTable('users')
        .onDelete('SET NULL')
    })
    this.schema.raw(
      'ALTER TABLE orders ADD CONSTRAINT orders_surcharge_check CHECK (surcharge >= 0)'
    )
    this.schema.alterTable('order_items', (table) => {
      table.decimal('discount', 10, 2).notNullable().defaultTo(0)
      table.string('discount_reason', 120).nullable()
    })
    this.schema.raw(
      'ALTER TABLE order_items ADD CONSTRAINT order_items_discount_check CHECK (discount >= 0 AND total >= 0)'
    )
  }

  async down() {
    this.schema.raw('ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_discount_check')
    this.schema.alterTable('order_items', (table) => {
      table.dropColumn('discount_reason')
      table.dropColumn('discount')
    })
    this.schema.raw('ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_surcharge_check')
    this.schema.alterTable('orders', (table) => {
      table.dropColumn('surcharge_by_id')
      table.dropColumn('surcharge_reason')
      table.dropColumn('surcharge')
    })
  }
}
