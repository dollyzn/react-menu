import { BaseSchema } from '@adonisjs/lucid/schema'

/** Items' `views` was never counted (always 0): the panel stops showing it. */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('items', (table) => table.dropColumn('views'))
  }

  async down() {
    this.schema.alterTable('items', (table) => {
      table.integer('views').unsigned().defaultTo(0)
    })
  }
}
