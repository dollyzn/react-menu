import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'
import db from '@adonisjs/lucid/services/db'

/**
 * Accounts whose e-mails differ only by case ("Ana@x" and "ana@x"): sign-in,
 * resets and invites treat them as one address, so they must be merged (or
 * one of them changed) before `users_email_lower_unique` can exist. Lists
 * each with its stores and last activity, to pick which one stays.
 */
export default class UsersEmailDuplicates extends BaseCommand {
  static commandName = 'users:email-duplicates'
  static description = 'List accounts whose e-mails differ only by case'
  static options: CommandOptions = { startApp: true }

  @flags.boolean({ description: 'With no pair left, make the lower(email) index unique' })
  declare createIndex: boolean

  async run() {
    const rows = await db
      .from('users as u')
      .leftJoin('store_user as su', 'su.user_id', 'u.id')
      .whereRaw(
        'lower(u.email) in (select lower(email) from users group by lower(email) having count(*) > 1)'
      )
      .groupBy('u.id', 'u.email', 'u.created_at', 'u.last_seen_at')
      .select('u.id', 'u.email', 'u.created_at', 'u.last_seen_at')
      .count('su.store_id as stores')
      .orderByRaw('lower(u.email), u.created_at')
    if (rows.length === 0) {
      if (!this.createIndex) {
        this.logger.success('No accounts differ only by case.')
        return
      }
      // The unique one first, the old one only once it exists: never no index.
      await db.transaction(async (trx) => {
        await trx.rawQuery(
          'create unique index if not exists users_email_lower_unique on users (lower(email))'
        )
        await trx.rawQuery('drop index if exists users_email_lower_index')
      })
      this.logger.success('users_email_lower_unique created: one account per e-mail, any case.')
      return
    }
    const table = this.ui.table()
    table.head(['E-mail', 'Account', 'Created', 'Last seen', 'Stores'])
    for (const row of rows) {
      table.row([
        row.email,
        row.id,
        new Date(row.created_at).toISOString().slice(0, 10),
        row.last_seen_at ? new Date(row.last_seen_at).toISOString().slice(0, 10) : '-',
        String(row.stores),
      ])
    }
    table.render()
    this.logger.warning(
      'Merge each pair (or change one address), then run this again with --create-index.'
    )
    if (this.createIndex) {
      this.logger.error('users_email_lower_unique was not created: pairs are left.')
      this.exitCode = 1
    }
  }
}
