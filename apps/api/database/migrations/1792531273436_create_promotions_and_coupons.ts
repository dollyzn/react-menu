import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Discounts (ADR 0029): promotions the menu applies by itself (a price off
 * some items or categories, on some days and hours), coupons the customer
 * types at checkout (or the cashier at the POS), and a discount the staff
 * give by hand at the POS or on the board.
 *
 * Orders keep what they got as snapshots: the promotion's name and the
 * price before it on each line, the coupon's code and both discounts on the
 * order, so reports and receipts survive a promotion or coupon deleted later.
 * `orders.total` = `subtotal` − `coupon_discount` − `manual_discount`.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('promotions', (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuid_generate_v4()'))
      table.uuid('store_id').notNullable().references('id').inTable('stores').onDelete('CASCADE')
      table.string('name', 80).notNullable()
      // percent: of the item's price; amount: R$ off each unit.
      table.enum('discount_type', ['percent', 'amount']).notNullable()
      table.decimal('value', 10, 2).notNullable()
      // Weekdays like opening hours (0 = Sunday … 6 = Saturday); null: every day.
      table.jsonb('weekdays').nullable()
      // "HH:mm" in the business time zone, end excluded; both null: all day.
      table.string('start_time', 5).nullable()
      table.string('end_time', 5).nullable()
      // Business dates, both included; null: no limit on that side.
      table.date('starts_on').nullable()
      table.date('ends_on').nullable()
      table.timestamp('paused_at', { useTz: true }).nullable()
      table.timestamps(true, true)
      table.index(['store_id'])
    })

    this.schema.createTable('promotion_items', (table) => {
      table
        .uuid('promotion_id')
        .notNullable()
        .references('id')
        .inTable('promotions')
        .onDelete('CASCADE')
      table.uuid('item_id').notNullable().references('id').inTable('items').onDelete('CASCADE')
      table.primary(['promotion_id', 'item_id'])
    })

    this.schema.createTable('promotion_categories', (table) => {
      table
        .uuid('promotion_id')
        .notNullable()
        .references('id')
        .inTable('promotions')
        .onDelete('CASCADE')
      table
        .integer('category_id')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('categories')
        .onDelete('CASCADE')
      table.primary(['promotion_id', 'category_id'])
    })

    this.schema.createTable('coupons', (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuid_generate_v4()'))
      table.uuid('store_id').notNullable().references('id').inTable('stores').onDelete('CASCADE')
      // Kept in capitals: customers type it in any case.
      table.string('code', 30).notNullable()
      table.string('description', 200).nullable()
      // percent: of the subtotal (up to `max_discount`); amount: R$ off the order.
      table.enum('discount_type', ['percent', 'amount']).notNullable()
      table.decimal('value', 10, 2).notNullable()
      table.decimal('max_discount', 10, 2).nullable()
      table.decimal('min_subtotal', 10, 2).nullable()
      table.date('starts_on').nullable()
      table.date('ends_on').nullable()
      // Orders not cancelled count; null: no limit.
      table.integer('usage_limit').nullable()
      // Per phone (both spellings of a mobile); null: no limit.
      table.integer('per_customer_limit').nullable()
      // Only for a phone with no order at the store yet.
      table.boolean('first_order_only').notNullable().defaultTo(false)
      table.timestamp('paused_at', { useTz: true }).nullable()
      table.uuid('created_by_id').nullable().references('id').inTable('users').onDelete('SET NULL')
      table.timestamps(true, true)
      table.unique(['store_id', 'code'])
    })

    this.schema.alterTable('orders', (table) => {
      table.uuid('coupon_id').nullable().references('id').inTable('coupons').onDelete('SET NULL')
      table.string('coupon_code', 30).nullable()
      table.decimal('coupon_discount', 10, 2).notNullable().defaultTo(0)
      table.decimal('manual_discount', 10, 2).notNullable().defaultTo(0)
      table.string('manual_discount_reason', 120).nullable()
      table
        .uuid('manual_discount_by_id')
        .nullable()
        .references('id')
        .inTable('users')
        .onDelete('SET NULL')
      table.index(['coupon_id'])
    })
    this.schema.raw(
      'ALTER TABLE orders ADD CONSTRAINT orders_discounts_check CHECK (coupon_discount >= 0 AND manual_discount >= 0 AND coupon_discount + manual_discount <= subtotal)'
    )

    this.schema.alterTable('order_items', (table) => {
      // The item's price before the promotion (null: none applied).
      table.decimal('list_unit_price', 10, 2).nullable()
      table
        .uuid('promotion_id')
        .nullable()
        .references('id')
        .inTable('promotions')
        .onDelete('SET NULL')
      table.string('promotion_name', 80).nullable()
    })

    this.schema.alterTable('stores', (table) => {
      // How much attendants may take off an order by hand (percent of its subtotal).
      table.integer('attendant_discount_limit').notNullable().defaultTo(10)
    })
  }

  async down() {
    this.schema.alterTable('stores', (table) => {
      table.dropColumn('attendant_discount_limit')
    })
    this.schema.alterTable('order_items', (table) => {
      table.dropColumn('promotion_name')
      table.dropColumn('promotion_id')
      table.dropColumn('list_unit_price')
    })
    this.schema.raw('ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_discounts_check')
    this.schema.alterTable('orders', (table) => {
      table.dropIndex(['coupon_id'])
      table.dropColumn('manual_discount_by_id')
      table.dropColumn('manual_discount_reason')
      table.dropColumn('manual_discount')
      table.dropColumn('coupon_discount')
      table.dropColumn('coupon_code')
      table.dropColumn('coupon_id')
    })
    this.schema.dropTable('coupons')
    this.schema.dropTable('promotion_categories')
    this.schema.dropTable('promotion_items')
    this.schema.dropTable('promotions')
  }
}
