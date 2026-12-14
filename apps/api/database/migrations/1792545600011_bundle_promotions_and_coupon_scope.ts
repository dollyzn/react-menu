import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Discounts, next steps (ADR 0029):
 *
 * - "Leve N, pague M" promotions (`kind = 'bundle'`): of every N units the
 *   promotion covers in an order, N − M go free, the cheapest ones. The
 *   line keeps what it took off in `order_items.promotion_discount` (its
 *   `total` is net of it), with the promotion's name and id as before.
 * - Coupons for some items or categories (`coupons.scoped`, with
 *   `coupon_items` and `coupon_categories`): the discount counts only the
 *   lines they cover. The flag is the coupon's own: a scoped coupon whose
 *   targets were all deleted covers nothing, never the whole order.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('promotions', (table) => {
      // price: a price off each unit (discount_type/value); bundle: leve N, pague M.
      table.string('kind', 10).notNullable().defaultTo('price')
      table.smallint('buy_quantity').nullable()
      table.smallint('pay_quantity').nullable()
    })
    this.schema.raw(
      `ALTER TABLE promotions ADD CONSTRAINT promotions_kind_check CHECK (
        kind = 'price' OR (kind = 'bundle' AND pay_quantity >= 1 AND buy_quantity > pay_quantity)
      )`
    )

    this.schema.alterTable('order_items', (table) => {
      table.decimal('promotion_discount', 10, 2).notNullable().defaultTo(0)
    })
    this.schema.raw(
      'ALTER TABLE order_items ADD CONSTRAINT order_items_promotion_discount_check CHECK (promotion_discount >= 0)'
    )

    this.schema.alterTable('coupons', (table) => {
      table.boolean('scoped').notNullable().defaultTo(false)
    })
    this.schema.createTable('coupon_items', (table) => {
      table.uuid('coupon_id').notNullable().references('id').inTable('coupons').onDelete('CASCADE')
      table.uuid('item_id').notNullable().references('id').inTable('items').onDelete('CASCADE')
      table.primary(['coupon_id', 'item_id'])
    })
    this.schema.createTable('coupon_categories', (table) => {
      table.uuid('coupon_id').notNullable().references('id').inTable('coupons').onDelete('CASCADE')
      table
        .integer('category_id')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('categories')
        .onDelete('CASCADE')
      table.primary(['coupon_id', 'category_id'])
    })
  }

  async down() {
    this.schema.dropTable('coupon_categories')
    this.schema.dropTable('coupon_items')
    this.schema.alterTable('coupons', (table) => {
      table.dropColumn('scoped')
    })
    this.schema.raw(
      'ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_promotion_discount_check'
    )
    this.schema.alterTable('order_items', (table) => {
      table.dropColumn('promotion_discount')
    })
    this.schema.raw('ALTER TABLE promotions DROP CONSTRAINT IF EXISTS promotions_kind_check')
    this.schema.alterTable('promotions', (table) => {
      table.dropColumn('pay_quantity')
      table.dropColumn('buy_quantity')
      table.dropColumn('kind')
    })
  }
}
