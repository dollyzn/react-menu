import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A choice group can also add its pick to the end of the item's name on the
 * staff screens ("Cortar ao meio?" + "Cortado ao meio": "Pastel de Carne
 * (Cortado ao meio)"), besides replacing a word of it (`replaces_in_name`).
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('option_groups', (table) => {
      table.boolean('appends_to_name').notNullable().defaultTo(false)
    })
  }

  async down() {
    this.schema.alterTable('option_groups', (table) => table.dropColumn('appends_to_name'))
  }
}
