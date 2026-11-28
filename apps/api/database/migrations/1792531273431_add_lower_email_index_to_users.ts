import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Lookups by e-mail ignore case (`User.findByEmail`, `lower(email) =
 * lower(?)`): this index keeps them off a scan of every user. Not unique
 * yet: addresses that differ only by case must be checked first (roadmap).
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw('create index users_email_lower_index on users (lower(email))')
  }

  async down() {
    this.schema.raw('drop index if exists users_email_lower_index')
  }
}
