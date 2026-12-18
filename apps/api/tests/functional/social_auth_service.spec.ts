import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import mail from '@adonisjs/mail/services/main'
import { UserStatusEnum } from '#enums/user_status'
import SocialAuthService, { type ProviderUser } from '#services/social_auth_service'
import { createStaff, createUser } from '#tests/helpers/fixtures'
import { emptyDatabase } from '#tests/helpers/database'

/** A request as the provider's callback would bring it, with the auth package ready. */
async function callbackContext() {
  const ctx = await testUtils.createHttpContext()
  const auth = await app.container.make('auth.manager')
  ctx.auth = auth.createAuthenticator(ctx)
  return ctx
}

const google = (email: string | null, overrides: Partial<ProviderUser> = {}): ProviderUser => ({
  id: 'google-123',
  email,
  emailVerificationState: 'verified',
  ...overrides,
})

test.group('Social sign-in rules', (group) => {
  group.each.setup(() => emptyDatabase)
  group.each.setup(() => {
    mail.fake()
    return () => mail.restore()
  })

  test('refuses what the provider does not vouch for, and unknown or blocked accounts', async ({
    assert,
  }) => {
    const service = await app.container.make(SocialAuthService)
    const inactive = await createStaff({ status: UserStatusEnum.INACTIVE })
    const noStore = await createUser()
    const ctx = await callbackContext()

    const cases = await Promise.all([
      service.signIn('google', google(null), ctx),
      service.signIn(
        'google',
        google('a@example.com', { emailVerificationState: 'unverified' }),
        ctx
      ),
      service.signIn('google', google('nobody@example.com'), ctx),
      service.signIn('google', google(inactive.email), ctx),
      service.signIn('google', google(noStore.email), ctx),
    ])

    for (const result of cases) assert.property(result, 'refused')
    assert.lengthOf(await db.from('user_social_accounts'), 0)
    assert.lengthOf(await db.from('login_challenges'), 0, 'no code sent to whom cannot enter')
  })

  test('a verified address of a member opens the second step and keeps no provider token', async ({
    assert,
  }) => {
    const service = await app.container.make(SocialAuthService)
    // Gmail's dots and case: the team saved the address normalized.
    const user = await createStaff({ email: 'anamaria@gmail.com' })

    const result = await service.signIn(
      'google',
      google('Ana.Maria@gmail.com'),
      await callbackContext()
    )

    assert.deepEqual(result, { status: 'two_factor' })
    const [link] = await db.from('user_social_accounts')
    assert.equal(link.user_id, user.id)
    assert.equal(link.provider_user_id, 'google-123')
    assert.notProperty(link, 'access_token')
    const challenge = await db.from('login_challenges').where('user_id', user.id).first()
    assert.equal(challenge.first_factor, 'google')
    const verified = await db.from('users').where('id', user.id).select('email_verified_at').first()
    assert.isNotNull(verified.email_verified_at)

    // Again: the same link, not a second one.
    await service.signIn('google', google('anamaria@gmail.com'), await callbackContext())
    assert.lengthOf(await db.from('user_social_accounts'), 1)
  })
})
