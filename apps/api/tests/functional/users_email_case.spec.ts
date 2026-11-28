import { test } from '@japa/runner'
import ace from '@adonisjs/core/services/ace'
import db from '@adonisjs/lucid/services/db'
import UsersEmailDuplicates from '../../commands/users_email_duplicates.js'
import User from '#models/user'
import { createUser } from '#tests/helpers/fixtures'
import { emptyDatabase } from '#tests/helpers/database'

test.group('One account per e-mail, any case', (group) => {
  group.each.setup(() => emptyDatabase)

  test('the database and the user form refuse the same address in another case', async ({
    client,
    assert,
  }) => {
    const admin = await createUser({ superUser: true })
    // Saved with capitals before the validators compared any case (a seeded ADMIN_USER).
    const ana = await createUser({ email: 'Ana@Example.com' })

    // The index (migration 1792531273432) holds even without the validator.
    const error = await db
      .table('users')
      .insert({
        ...(await db.from('users').where('id', ana.id).first()),
        id: undefined,
        email: 'ana@example.com',
      })
      .catch((caught: Error) => caught)
    assert.include(String(error), 'users_email_lower_unique')

    // The form saves addresses lowercased: the old exact check missed "Ana@Example.com".
    const store = await client
      .post('/api/v1/users')
      .json({ name: 'Ana 2', email: 'ana@example.com', password: 'secret123' })
      .loginAs(admin)
    store.assertStatus(422)

    const other = await createUser({ email: 'bia@example.com' })
    const update = await client
      .put(`/api/v1/users/${other.id}`)
      .json({ name: 'Bia', email: 'ana@example.com', storeIds: [] })
      .loginAs(admin)
    update.assertStatus(422)
    // Her own address in another case is still hers.
    const own = await client
      .put(`/api/v1/users/${ana.id}`)
      .json({ name: 'Ana', email: 'Ana@example.com', storeIds: [] })
      .loginAs(admin)
    own.assertStatus(200)
  })

  test('users:email-duplicates lists pairs, and makes the index unique once none is left', async ({
    assert,
  }) => {
    // As a database that had pairs when the migration ran: no unique index yet.
    await db.rawQuery('drop index if exists users_email_lower_unique')
    await db.rawQuery('create index if not exists users_email_lower_index on users (lower(email))')
    try {
      const first = await createUser({ email: 'caio@example.com' })
      await createUser({ email: 'Caio@example.com' })

      const listing = await ace.create(UsersEmailDuplicates, [])
      listing.ui.switchMode('raw')
      await listing.exec()
      listing.assertSucceeded()
      assert.include(JSON.stringify(listing.ui.logger.getLogs()), 'Caio@example.com')

      // With a pair left, --create-index changes nothing.
      const refused = await ace.create(UsersEmailDuplicates, ['--create-index'])
      refused.ui.switchMode('raw')
      await refused.exec()
      const before = await db.rawQuery(
        "select 1 from pg_indexes where indexname = 'users_email_lower_unique'"
      )
      assert.lengthOf(before.rows, 0)

      await User.query().where('email', 'Caio@example.com').delete()
      assert.exists(await User.find(first.id))
      const create = await ace.create(UsersEmailDuplicates, ['--create-index'])
      create.ui.switchMode('raw')
      await create.exec()
      create.assertSucceeded()
      const after = await db.rawQuery(
        "select 1 from pg_indexes where indexname = 'users_email_lower_unique'"
      )
      assert.lengthOf(after.rows, 1)
    } finally {
      // Back as the migration leaves a clean database.
      await db.rawQuery('drop index if exists users_email_lower_index')
      await db.rawQuery(
        'create unique index if not exists users_email_lower_unique on users (lower(email))'
      )
    }
  })
})
