import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Live wait time and stalled orders:
 * - `kitchen_events`: each time the kitchen marks pastries done ("Fiz"),
 *   how many. The pace (minutes per pastry) is learned from them.
 * - `stores.fry_minutes`: what the kitchen's "done" leaves out (frying
 *   comes after), added to every estimate.
 * - `stores.stalled_after_minutes`: an order in the queue or being made
 *   that long without moving stands out on the board (null: off).
 * - `orders.moved_at`: its last status change or kitchen progress
 *   (backfilled from the status history).
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('kitchen_events', (table) => {
      table.increments('id')
      table.uuid('store_id').notNullable().references('id').inTable('stores').onDelete('CASCADE')
      table.integer('units').notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.now())
      table.index(['store_id', 'created_at'])
    })

    this.schema.alterTable('stores', (table) => {
      table.integer('fry_minutes').notNullable().defaultTo(5)
      table.integer('stalled_after_minutes').nullable().defaultTo(15)
    })

    this.schema.alterTable('orders', (table) => {
      table.timestamp('moved_at', { useTz: true }).nullable()
    })
    this.defer(async (db) => {
      await db.rawQuery(`
        update orders set moved_at = coalesce(
          (select max(h.created_at) from order_status_histories h where h.order_id = orders.id),
          orders.created_at
        )
      `)
    })
  }

  async down() {
    this.schema.alterTable('orders', (table) => {
      table.dropColumn('moved_at')
    })
    this.schema.alterTable('stores', (table) => {
      table.dropColumn('fry_minutes')
      table.dropColumn('stalled_after_minutes')
    })
    this.schema.dropTable('kitchen_events')
  }
}
