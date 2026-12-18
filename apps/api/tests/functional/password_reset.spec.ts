import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import PasswordResetService from '#services/password_reset_service'
import mail from '@adonisjs/mail/services/main'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import PasswordResetToken from '#models/password_reset_token'
import ResetPasswordNotification from '#mails/reset_password_notification'
import { createStaff } from '#tests/helpers/fixtures'
import { SESSION_COOKIE, TRUST_COOKIE, signIn } from '#tests/helpers/sign_in'
import { emptyDatabase } from '#tests/helpers/database'

/** Token from the link in the last queued reset e-mail. */
function tokenFromMail(fake: ReturnType<typeof mail.fake>) {
  const [message] = fake.mails.queued((queued) => queued instanceof ResetPasswordNotification)
  const url = (message as unknown as { resetUrl: string }).resetUrl
  return new URL(url).searchParams.get('token')!
}

test.group('Password reset', (group) => {
  group.each.setup(() => emptyDatabase)
  group.each.setup(() => {
    mail.fake()
    return () => mail.restore()
  })

  test('answers the same for unknown e-mails and only mails real accounts', async ({ client }) => {
    const fake = mail.fake()
    const user = await createStaff()

    const known = await client.post('/api/v1/auth/forgot-password').json({ email: user.email })
    const unknown = await client
      .post('/api/v1/auth/forgot-password')
      .json({ email: 'nobody@example.com' })

    known.assertStatus(200)
    unknown.assertStatus(200)
    unknown.assertBodyContains({ message: known.body().message })
    fake.mails.assertQueuedCount(ResetPasswordNotification, 1)
    fake.mails.assertQueued(ResetPasswordNotification, (sent) => {
      sent.build()
      return sent.message.hasTo(user.email)
    })
  })

  test("an address with _ or % never finds someone else's account", async () => {
    const fake = mail.fake()
    await createStaff({ email: 'jxdoe@example.com' })
    const resets = await app.container.make(PasswordResetService)

    // Its own network: the other tests' requests per IP stay theirs.
    for (const email of ['j_doe@example.com', 'j%@example.com']) {
      await resets.request(email, '203.0.113.7')
    }
    fake.mails.assertQueuedCount(ResetPasswordNotification, 0)
    // The account itself still gets its link.
    await resets.request('JXDOE@example.com', '203.0.113.7')
    fake.mails.assertQueuedCount(ResetPasswordNotification, 1)
  })

  test('the link sets a new password once and ends every session and trusted device', async ({
    client,
    assert,
  }) => {
    const user = await createStaff({ password: 'old-password' })
    // A real session (both steps), on a trusted browser.
    const signedIn = await signIn(
      client,
      { email: user.email, password: 'old-password' },
      { remember: true }
    )
    const before = await db.from('auth_access_tokens').where('tokenable_id', user.id)
    assert.lengthOf(before, 1)
    await db.from('users').where('id', user.id).update({ last_seen_at: new Date() })

    const fake = mail.fake()
    await client.post('/api/v1/auth/forgot-password').json({ email: user.email })
    const token = tokenFromMail(fake)

    const reset = await client
      .post('/api/v1/auth/reset-password')
      .json({ token, password: 'new-password-123' })
    const sessionsLeft = await db.from('auth_access_tokens').where('tokenable_id', user.id)
    const devicesLeft = await db.from('trusted_devices').where('user_id', user.id)
    const oldSession = await client
      .get('/api/v1/auth/me')
      .withCookie(SESSION_COOKIE, signedIn.session)
    const reused = await client
      .post('/api/v1/auth/reset-password')
      .json({ token, password: 'another-password' })
    const oldLogin = await client
      .post('/api/v1/auth/login')
      .json({ email: user.email, password: 'old-password' })
    mail.restore()

    reset.assertStatus(200)
    assert.lengthOf(sessionsLeft, 0)
    assert.lengthOf(devicesLeft, 0, 'the old trust asks for the code again')
    const seen = await db.from('users').where('id', user.id).select('last_seen_at').first()
    assert.isNull(seen.last_seen_at, 'no longer "online" on the team page')
    oldSession.assertStatus(401)
    reused.assertStatus(422)
    oldLogin.assertStatus(400)
    // With the new password, the old trust cookie no longer skips the code.
    const withOldTrust = await client
      .post('/api/v1/auth/login')
      .withCookie(TRUST_COOKIE, signedIn.trust!)
      .json({ email: user.email, password: 'new-password-123' })
    withOldTrust.assertStatus(200)
    assert.exists(withOldTrust.body().data.twoFactor)
    const tokens = await PasswordResetToken.query().where('userId', user.id)
    assert.isNotNull(tokens[0].usedAt)
  })

  test('expired links are refused and only the latest link works', async ({ client }) => {
    const fake = mail.fake()
    const user = await createStaff()

    await client.post('/api/v1/auth/forgot-password').json({ email: user.email })
    const first = tokenFromMail(fake)
    fake.mails.clear()
    await client.post('/api/v1/auth/forgot-password').json({ email: user.email })
    const second = tokenFromMail(fake)

    const old = await client
      .post('/api/v1/auth/reset-password')
      .json({ token: first, password: 'new-password-123' })
    await PasswordResetToken.query()
      .where('userId', user.id)
      .update({ expiresAt: DateTime.now().minus({ minutes: 1 }).toSQL() })
    const expired = await client
      .post('/api/v1/auth/reset-password')
      .json({ token: second, password: 'new-password-123' })

    old.assertStatus(422)
    expired.assertStatus(422)
    expired.assertBodyContains({ code: 'E_RESET_TOKEN_INVALID' })
  })
})
