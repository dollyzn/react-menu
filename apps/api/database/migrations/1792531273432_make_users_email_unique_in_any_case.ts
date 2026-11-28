import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * One account per e-mail, in any case: `users_email_lower_index` becomes
 * unique. Accounts that differ only by case must be merged first; while any
 * pair exists, the index stays as it is and this says so instead of failing
 * the deploy: `node ace users:email-duplicates` lists them, and once they are
 * merged `--create-index` makes it unique.
 */
export default class extends BaseSchema {
  async up() {
    this.defer(async (db) => {
      const pairs = await db
        .from('users')
        .select(db.raw('lower(email) as email'))
        .count('* as accounts')
        .groupByRaw('lower(email)')
        .havingRaw('count(*) > 1')
      if (pairs.length > 0) {
        console.warn(
          `users: ${pairs.length} e-mail(s) with more than one account in different case; ` +
            'run `node ace users:email-duplicates`, merge them, then `node ace users:email-duplicates --create-index`.'
        )
        return
      }
      await db.rawQuery('drop index if exists users_email_lower_index')
      await db.rawQuery('create unique index users_email_lower_unique on users (lower(email))')
    })
  }

  async down() {
    this.defer(async (db) => {
      await db.rawQuery('drop index if exists users_email_lower_unique')
      await db.rawQuery(
        'create index if not exists users_email_lower_index on users (lower(email))'
      )
    })
  }
}
