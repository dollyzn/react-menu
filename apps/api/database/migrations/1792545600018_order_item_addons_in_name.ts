import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Whether the line's `display_name` already says this pick ("Pastel de
 * Mussarela (Cortado ao meio)"): the staff screens don't list it again.
 * Orders placed before keep listing every pick.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('order_item_addons', (table) => {
      table.boolean('in_name').notNullable().defaultTo(false)
    })
  }

  async down() {
    this.schema.alterTable('order_item_addons', (table) => table.dropColumn('in_name'))
  }
}
