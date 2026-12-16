import { BaseSchema } from '@adonisjs/lucid/schema'

/** The nightly prune (`PruneNotifications`) finds old rows by `created_at` alone. */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('notifications', (table) => {
      table.index(['created_at'], 'notifications_created_at_index')
    })
  }

  async down() {
    this.schema.alterTable('notifications', (table) => {
      table.dropIndex(['created_at'], 'notifications_created_at_index')
    })
  }
}
