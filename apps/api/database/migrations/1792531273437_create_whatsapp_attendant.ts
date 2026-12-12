import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * WhatsApp attendant (ADR 0030):
 * - `whatsapp_accounts`: the switches (attendant, its AI) and the model.
 * - `whatsapp_conversations`: one per store and phone: the bot's state, the
 *   service window, the cart and the AI's last turns.
 * - `whatsapp_inbound_messages`: what customers sent, once per wamid.
 * - `whatsapp_bot_usages`: each AI turn and transcription, with its tokens.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('whatsapp_accounts', (table) => {
      table.boolean('attendant_enabled').notNullable().defaultTo(false)
      table.boolean('attendant_ai').notNullable().defaultTo(false)
      table.string('attendant_model', 200).nullable()
    })

    this.schema.createTable('whatsapp_conversations', (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuid_generate_v4()'))
      table.uuid('store_id').notNullable().references('id').inTable('stores').onDelete('CASCADE')
      /** Normalized (with the ninth digit): matches the orders' phones. */
      table.string('phone', 20).notNullable()
      /** Meta's id to answer to (may lack the ninth digit). */
      table.string('wa_id', 20).notNullable()
      table.string('profile_name', 120).nullable()
      table.string('state', 10).notNullable().defaultTo('bot')
      table.timestamp('human_until', { useTz: true }).nullable()
      table.string('handoff_reason', 300).nullable()
      table.timestamp('last_inbound_at', { useTz: true }).notNullable()
      table.string('last_text', 300).nullable()
      table.jsonb('cart').notNullable().defaultTo('[]')
      table.integer('cart_version').notNullable().defaultTo(0)
      table.jsonb('ai_messages').notNullable().defaultTo('[]')
      table.timestamp('busy_until', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()
      table.unique(['store_id', 'phone'])
      table.index(['store_id', 'last_inbound_at'])
    })

    this.schema.createTable('whatsapp_inbound_messages', (table) => {
      table.increments('id')
      table.uuid('store_id').notNullable().references('id').inTable('stores').onDelete('CASCADE')
      table
        .uuid('conversation_id')
        .notNullable()
        .references('id')
        .inTable('whatsapp_conversations')
        .onDelete('CASCADE')
      table.string('wamid', 200).notNullable().unique()
      /** text, audio, button (a button's id), other. */
      table.string('type', 20).notNullable()
      table.text('text').nullable()
      /** A tapped button's id (ours). */
      table.string('button_id', 100).nullable()
      table.string('media_id', 200).nullable()
      /** pending → handled; ignored (the bot was paused or off). */
      table.string('status', 10).notNullable().defaultTo('pending')
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.index(['conversation_id', 'status'])
    })

    this.schema.createTable('whatsapp_bot_usages', (table) => {
      table.increments('id')
      table.uuid('store_id').notNullable().references('id').inTable('stores').onDelete('CASCADE')
      table
        .uuid('conversation_id')
        .nullable()
        .references('id')
        .inTable('whatsapp_conversations')
        .onDelete('SET NULL')
      /** chat (a turn of the AI) or transcription. */
      table.string('kind', 16).notNullable()
      table.string('model', 200).notNullable()
      table.integer('input_tokens').notNullable().defaultTo(0)
      table.integer('output_tokens').notNullable().defaultTo(0)
      table.integer('reasoning_tokens').notNullable().defaultTo(0)
      table.integer('cache_read_tokens').notNullable().defaultTo(0)
      table.integer('cache_write_tokens').notNullable().defaultTo(0)
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.index(['store_id', 'created_at'])
      table.index(['conversation_id', 'created_at'])
    })
  }

  async down() {
    this.schema.dropTable('whatsapp_bot_usages')
    this.schema.dropTable('whatsapp_inbound_messages')
    this.schema.dropTable('whatsapp_conversations')
    this.schema.alterTable('whatsapp_accounts', (table) => {
      table.dropColumn('attendant_enabled')
      table.dropColumn('attendant_ai')
      table.dropColumn('attendant_model')
    })
  }
}
