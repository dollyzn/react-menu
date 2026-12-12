import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The menu goes as pages the shape of a phone's screen (ADR 0030 addendum):
 * every page's media id on Meta, in order. `menu_image_media_id` stays the
 * cover's (the welcome's header).
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_accounts', (table) => {
      table.jsonb('menu_image_pages').nullable()
    })
  }

  async down() {
    this.schema.alterTable('whatsapp_accounts', (table) => {
      table.dropColumn('menu_image_pages')
    })
  }
}
