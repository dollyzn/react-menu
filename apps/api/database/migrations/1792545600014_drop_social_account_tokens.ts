import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The provider's access and refresh tokens were saved in plain text and never
 * used: the sign-in only needs the provider's id. Dropped with what they held.
 */
export default class extends BaseSchema {
  protected tableName = 'user_social_accounts'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('access_token')
      table.dropColumn('refresh_token')
      table.dropColumn('expires_at')
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.text('access_token').nullable()
      table.text('refresh_token').nullable()
      table.timestamp('expires_at').nullable()
    })
  }
}
