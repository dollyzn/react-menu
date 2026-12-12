import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * What customers send besides words (ADR 0030): their audios and photos,
 * kept for the team to hear and see (a transcript isn't always right). In
 * the database, not on the public disks: only the store's front of house
 * reads them, through the API. Pruned after 30 days.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('whatsapp_media', (table) => {
      table.increments('id')
      table.uuid('store_id').notNullable().references('id').inTable('stores').onDelete('CASCADE')
      table
        .integer('inbound_message_id')
        .notNullable()
        .unique()
        .references('id')
        .inTable('whatsapp_inbound_messages')
        .onDelete('CASCADE')
      table.string('mime_type', 100).notNullable()
      table.integer('size').notNullable()
      table.binary('bytes').notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.index(['created_at'])
    })

    this.schema.alterTable('whatsapp_inbound_messages', (table) => {
      /** Why the media couldn't be kept: too_large, failed. */
      table.string('media_problem', 20).nullable()
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_inbound_messages', (table) => {
      table.dropColumn('media_problem')
    })
    this.schema.dropTable('whatsapp_media')
  }
}
