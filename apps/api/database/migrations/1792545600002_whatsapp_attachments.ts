import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Files a person of the store sends from Conversas (ADR 0030): a photo or
 * a document. Meta keeps its copy for 30 days; ours lets the panel show
 * what went, read only through the store, pruned with the customers' media.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('whatsapp_attachments', (table) => {
      table.increments('id')
      table.uuid('store_id').notNullable().references('id').inTable('stores').onDelete('CASCADE')
      table
        .uuid('message_id')
        .notNullable()
        .unique()
        .references('id')
        .inTable('whatsapp_messages')
        .onDelete('CASCADE')
      table.string('mime_type', 100).notNullable()
      table.string('filename', 255).notNullable()
      table.integer('size').notNullable()
      table.binary('bytes').notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.index(['created_at'])
    })
  }

  async down() {
    this.schema.dropTable('whatsapp_attachments')
  }
}
