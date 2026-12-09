import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Every sign-in that opened a session (renewals don't count), for the
 * "Novo acesso" e-mail: a device the account hasn't used in 90 days gets one.
 * Session rows can't tell this: they go when the session ends.
 *
 * - device: browser and system without versions ("Chrome em Windows").
 * - country: ISO code from the GeoIP database, when it knew the IP.
 * - alert_token_hash: SHA-256 of the "Não foi você?" link of its e-mail;
 *   secured_at is when that link ended the account's sessions, reset_sent_at
 *   when the password reset e-mail went after it (a retry sends it if not).
 *
 * Rows older than 90 days are deleted as the user signs in again, so each
 * account keeps at least its last sign-in (an old account isn't taken for a
 * new one).
 *
 * login_challenges.first_factor: 'password' or 'google'. Only a challenge
 * opened by the password tells "Alguém acertou a sua senha" when wrong codes
 * lock it.
 */
export default class extends BaseSchema {
  protected tableName = 'sign_ins'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuid_generate_v4()'))
      table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.string('device', 120).nullable()
      table.text('user_agent').nullable()
      table.string('ip_address', 45).nullable()
      table.string('country', 2).nullable()
      table.string('alert_token_hash', 64).nullable().unique()
      table.timestamp('secured_at', { useTz: true }).nullable()
      table.timestamp('reset_sent_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.index(['user_id', 'created_at'])
    })
    this.schema.alterTable('login_challenges', (table) => {
      table.string('first_factor', 10).notNullable().defaultTo('password')
    })
  }

  async down() {
    this.schema.alterTable('login_challenges', (table) => {
      table.dropColumn('first_factor')
    })
    this.schema.dropTable(this.tableName)
  }
}
