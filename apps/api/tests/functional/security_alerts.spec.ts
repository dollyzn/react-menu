import { createHash, randomBytes } from 'node:crypto'
import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import db from '@adonisjs/lucid/services/db'
import mail from '@adonisjs/mail/services/main'
import { DateTime } from 'luxon'
import FailedSignInsNotification from '#mails/failed_sign_ins_notification'
import NewSignInNotification from '#mails/new_sign_in_notification'
import PasswordGuessedNotification from '#mails/password_guessed_notification'
import ResetPasswordNotification from '#mails/reset_password_notification'
import SignInCodeNotification from '#mails/sign_in_code_notification'
import app from '@adonisjs/core/services/app'
import SecurityAlertService, { FAILED_PASSWORDS_PER_HOUR } from '#services/security_alert_service'
import { createStaff } from '#tests/helpers/fixtures'
import { UserStatusEnum } from '#enums/user_status'
import { CHALLENGE_COOKIE, SESSION_COOKIE, TRUST_COOKIE } from '#tests/helpers/sign_in'
import { emptyDatabase } from '#tests/helpers/database'

const PASSWORD = 'secret123'
const CHROME_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
const CHROME_WINDOWS_NEXT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'

/**
 * Both steps of a sign-in from `userAgent`, with the mail fake on the whole
 * time, so the new-sign-in alert (sent when the session opens) is caught.
 */
async function signInFrom(
  client: ApiClient,
  email: string,
  userAgent: string,
  options: { remember?: boolean } = {}
) {
  const mails = mail.fake()
  const first = await client
    .post('/api/v1/auth/login')
    .header('user-agent', userAgent)
    .json({ email, password: PASSWORD })
  first.assertStatus(200)
  const [message] = mails.mails.queued((queued) => queued instanceof SignInCodeNotification)
  const second = await client
    .post('/api/v1/auth/two-factor')
    .header('user-agent', userAgent)
    .withCookie(CHALLENGE_COOKIE, first.cookie(CHALLENGE_COOKIE)!.value)
    .json({ code: (message as SignInCodeNotification).code, remember: options.remember ?? false })
  second.assertStatus(200)
  const alerts = mails.mails.queued(
    (queued) => queued instanceof NewSignInNotification
  ) as NewSignInNotification[]
  mail.restore()
  return {
    alerts,
    session: second.cookie(SESSION_COOKIE)!.value,
    trust: second.cookie(TRUST_COOKIE)?.value,
  }
}

const tokenOf = (alert: NewSignInNotification) =>
  new URL(alert.secureUrl).searchParams.get('token')!

test.group('Security alerts: new sign-in', (group) => {
  group.each.setup(() => emptyDatabase)
  group.each.setup(() => () => mail.restore())

  test('the first sign-in and known devices send nothing; a new device does', async ({
    client,
    assert,
  }) => {
    const user = await createStaff({ password: PASSWORD })

    const first = await signInFrom(client, user.email, CHROME_WINDOWS)
    assert.lengthOf(first.alerts, 0, 'the first sign-in of an account (an invite) is not news')

    // A browser update is the same device.
    const again = await signInFrom(client, user.email, CHROME_WINDOWS_NEXT)
    assert.lengthOf(again.alerts, 0)

    const other = await signInFrom(client, user.email, FIREFOX_LINUX)
    assert.lengthOf(other.alerts, 1)
    const [alert] = other.alerts
    await alert.build()
    assert.include(alert.message.toJSON().message.html as string, 'Firefox em Linux')
    assert.match(alert.secureUrl, /\/app\/secure-account\?token=[\w-]{40,}$/)

    const rows = await db.from('sign_ins').where('user_id', user.id).orderBy('created_at')
    assert.deepEqual(
      rows.map((row) => row.device),
      ['Chrome em Windows', 'Chrome em Windows', 'Firefox em Linux']
    )
    assert.isNull(rows[2].country, 'no GeoIP database in tests')
    assert.lengthOf(
      rows.filter((row) => row.alert_token_hash),
      1,
      'only the alert keeps a link'
    )
  })

  test('two sign-ins at once from a new device send one alert', async ({ client, assert }) => {
    const user = await createStaff({ password: PASSWORD })
    await signInFrom(client, user.email, CHROME_WINDOWS)
    const alerts = await app.container.make(SecurityAlertService)
    const request = {
      ip: () => '203.0.113.7',
      header: (name: string) => (name === 'user-agent' ? FIREFOX_LINUX : undefined),
    } as unknown as Parameters<SecurityAlertService['signedIn']>[1]

    const mails = mail.fake()
    await Promise.all([alerts.signedIn(user, request), alerts.signedIn(user, request)])
    assert.lengthOf(
      mails.mails.queued((queued) => queued instanceof NewSignInNotification),
      1
    )
    assert.lengthOf(await db.from('sign_ins').where('user_id', user.id), 3)
  })

  test('a device last used more than 90 days ago is new again, and the old row goes', async ({
    client,
    assert,
  }) => {
    const user = await createStaff({ password: PASSWORD })
    await db.table('sign_ins').insert({
      user_id: user.id,
      device: 'Chrome em Windows',
      created_at: DateTime.now().minus({ days: 120 }).toJSDate(),
    })

    const { alerts } = await signInFrom(client, user.email, CHROME_WINDOWS)
    assert.lengthOf(alerts, 1, 'an account back after months is not a first sign-in')

    const rows = await db.from('sign_ins').where('user_id', user.id)
    assert.lengthOf(rows, 1, 'older than 90 days: pruned')
  })

  test('a trusted device signs in without the code and without an alert', async ({
    client,
    assert,
  }) => {
    const user = await createStaff({ password: PASSWORD })
    const { trust } = await signInFrom(client, user.email, CHROME_WINDOWS, { remember: true })

    const mails = mail.fake()
    const login = await client
      .post('/api/v1/auth/login')
      .header('user-agent', CHROME_WINDOWS)
      .withCookie(TRUST_COOKIE, trust!)
      .json({ email: user.email, password: PASSWORD })
    login.assertStatus(200)
    assert.exists(login.body().data.user)
    assert.lengthOf(mails.mails.queued(), 0)
    assert.lengthOf(await db.from('sign_ins').where('user_id', user.id), 2, 'still recorded')
  })
})

test.group('Security alerts: "Não foi você?"', (group) => {
  group.each.setup(() => emptyDatabase)
  group.each.setup(() => () => mail.restore())

  test('ends every session and trusted device, then e-mails a reset link; again is a no-op', async ({
    client,
    assert,
  }) => {
    const user = await createStaff({ password: PASSWORD })
    const mine = await signInFrom(client, user.email, CHROME_WINDOWS, { remember: true })
    const theirs = await signInFrom(client, user.email, FIREFOX_LINUX)
    const token = tokenOf(theirs.alerts[0])

    const mails = mail.fake()
    const secure = await client.post('/api/v1/auth/secure-account').json({ token })
    secure.assertStatus(200)
    assert.lengthOf(
      mails.mails.queued((queued) => queued instanceof ResetPasswordNotification),
      1
    )
    assert.lengthOf(await db.from('auth_access_tokens').where('tokenable_id', user.id), 0)
    assert.lengthOf(await db.from('trusted_devices').where('user_id', user.id), 0)

    for (const session of [mine.session, theirs.session]) {
      const me = await client.get('/api/v1/auth/me').withCookie(SESSION_COOKIE, session)
      me.assertStatus(401)
    }

    // A repeated click (or the web's retry) answers the same, and sends nothing more.
    const again = await client.post('/api/v1/auth/secure-account').json({ token })
    again.assertStatus(200)
    assert.lengthOf(mails.mails.queued(), 1)
  })

  test('turns off the authenticator app, its recovery codes and push to the browsers', async ({
    client,
    assert,
  }) => {
    const user = await createStaff({ password: PASSWORD })
    await signInFrom(client, user.email, CHROME_WINDOWS)
    const intruder = await signInFrom(client, user.email, FIREFOX_LINUX)
    // Even one turned on before the alerted sign-in: the intruder may have
    // used a device the account already knew.
    await db.transaction(async (trx) => {
      await trx
        .from('users')
        .where('id', user.id)
        .update({
          two_factor_secret: 'encrypted-secret',
          two_factor_pending_secret: 'pending-secret',
          two_factor_enabled_at: DateTime.now().minus({ days: 3 }).toJSDate(),
        })
      await trx.table('user_recovery_codes').insert({
        user_id: user.id,
        code_hash: 'x'.repeat(64),
        created_at: new Date(),
      })
      await trx.table('push_registrations').insert({
        user_id: user.id,
        fid: 'intruder-browser',
        created_at: new Date(),
        updated_at: new Date(),
      })
    })

    const secured = await client
      .post('/api/v1/auth/secure-account')
      .json({ token: tokenOf(intruder.alerts[0]) })
    secured.assertStatus(200)
    const cleared = await db.from('users').where('id', user.id).first()
    assert.isNull(cleared.two_factor_secret)
    assert.isNull(cleared.two_factor_enabled_at)
    assert.isNull(cleared.two_factor_pending_secret)
    assert.lengthOf(await db.from('user_recovery_codes').where('user_id', user.id), 0)
    assert.lengthOf(await db.from('push_registrations').where('user_id', user.id), 0)
  })

  test('again sends the reset e-mail when the first time failed before it went', async ({
    client,
    assert,
  }) => {
    const user = await createStaff({ password: PASSWORD })
    await signInFrom(client, user.email, CHROME_WINDOWS)
    const intruder = await signInFrom(client, user.email, FIREFOX_LINUX)
    const token = tokenOf(intruder.alerts[0])
    // Sessions ended, then the e-mail never went (the queue was down).
    await db
      .from('sign_ins')
      .where('alert_token_hash', createHash('sha256').update(token).digest('hex'))
      .update({ secured_at: new Date() })

    const mails = mail.fake()
    const again = await client.post('/api/v1/auth/secure-account').json({ token })
    again.assertStatus(200)
    assert.lengthOf(
      mails.mails.queued((queued) => queued instanceof ResetPasswordNotification),
      1
    )
    const third = await client.post('/api/v1/auth/secure-account').json({ token })
    third.assertStatus(200)
    assert.lengthOf(mails.mails.queued(), 1)
  })

  test('refuses an unknown or expired link', async ({ client }) => {
    const user = await createStaff({ password: PASSWORD })
    await signInFrom(client, user.email, CHROME_WINDOWS)
    const { alerts } = await signInFrom(client, user.email, FIREFOX_LINUX)

    const unknown = await client.post('/api/v1/auth/secure-account').json({ token: 'x'.repeat(43) })
    unknown.assertStatus(422)
    unknown.assertBodyContains({ code: 'E_SECURE_LINK_INVALID' })

    await db
      .from('sign_ins')
      .whereNotNull('alert_token_hash')
      .update({ created_at: DateTime.now().minus({ days: 8 }).toJSDate() })
    const expired = await client
      .post('/api/v1/auth/secure-account')
      .json({ token: tokenOf(alerts[0]) })
    expired.assertStatus(422)
    expired.assertBodyContains({ code: 'E_SECURE_LINK_INVALID' })
  })

  test('validates the token', async ({ client }) => {
    const response = await client.post('/api/v1/auth/secure-account').json({ token: 'short' })
    response.assertStatus(422)
  })
})

test.group('Security alerts: password guessed', (group) => {
  group.each.setup(() => emptyDatabase)
  group.each.setup(() => () => mail.restore())

  test('a challenge locked by wrong codes tells the owner, once a day', async ({
    client,
    assert,
  }) => {
    const user = await createStaff({ password: PASSWORD })
    const mails = mail.fake()

    const lockOneChallenge = async () => {
      const login = await client
        .post('/api/v1/auth/login')
        .header('user-agent', FIREFOX_LINUX)
        .json({ email: user.email, password: PASSWORD })
      const challenge = login.cookie(CHALLENGE_COOKIE)!.value
      const [message] = mails.mails.queued((queued) => queued instanceof SignInCodeNotification)
      const wrong = (message as SignInCodeNotification).code === '000000' ? '111111' : '000000'
      for (let attempt = 0; attempt < 5; attempt++) {
        await client
          .post('/api/v1/auth/two-factor')
          .header('user-agent', FIREFOX_LINUX)
          .withCookie(CHALLENGE_COOKIE, challenge)
          .json({ code: wrong })
      }
    }

    await lockOneChallenge()
    const alerts = () =>
      mails.mails.queued((queued) => queued instanceof PasswordGuessedNotification)
    assert.lengthOf(alerts(), 1)
    const alert = alerts()[0] as PasswordGuessedNotification
    await alert.build()
    assert.include(alert.message.toJSON().message.html as string, 'Firefox em Linux')

    await lockOneChallenge()
    assert.lengthOf(alerts(), 1, 'at most one a day')
  })

  test('after Google no password was typed: a locked challenge sends nothing', async ({
    client,
    assert,
  }) => {
    const user = await createStaff({ password: PASSWORD })
    const token = randomBytes(32).toString('base64url')
    await db.table('login_challenges').insert({
      user_id: user.id,
      token_hash: createHash('sha256').update(token).digest('hex'),
      method: 'email',
      first_factor: 'google',
      expires_at: DateTime.now().plus({ minutes: 10 }).toJSDate(),
      created_at: new Date(),
    })
    const mails = mail.fake()
    for (let attempt = 0; attempt < 5; attempt++) {
      await client
        .post('/api/v1/auth/two-factor')
        .withCookie(CHALLENGE_COOKIE, token)
        .json({ code: '000000' })
    }
    assert.lengthOf(mails.mails.queued(), 0)
  })

  test('a single wrong code sends nothing', async ({ client, assert }) => {
    const user = await createStaff({ password: PASSWORD })
    const mails = mail.fake()
    const login = await client
      .post('/api/v1/auth/login')
      .json({ email: user.email, password: PASSWORD })
    const [message] = mails.mails.queued((queued) => queued instanceof SignInCodeNotification)
    const code = (message as SignInCodeNotification).code
    await client
      .post('/api/v1/auth/two-factor')
      .withCookie(CHALLENGE_COOKIE, login.cookie(CHALLENGE_COOKIE)!.value)
      .json({ code: code === '000000' ? '111111' : '000000' })
    assert.lengthOf(
      mails.mails.queued((queued) => queued instanceof PasswordGuessedNotification),
      0
    )
  })
})

test.group('Security alerts: many wrong passwords', (group) => {
  group.each.setup(() => emptyDatabase)
  group.each.setup(() => () => mail.restore())

  /** One wrong password from its own IP: the per-IP limit never kicks in. */
  const wrongPassword = (client: ApiClient, email: string, attempt: number) =>
    client
      .post('/api/v1/auth/login')
      .header('x-forwarded-for', `200.150.${Math.floor(attempt / 200)}.${attempt % 200}`)
      .json({ email, password: 'wrong-password' })

  test('wrong passwords spread over many IPs reach the owner once, and lock nothing', async ({
    client,
    assert,
  }) => {
    const user = await createStaff({ password: PASSWORD })
    const mails = mail.fake()
    const alerts = () => mails.mails.queued((queued) => queued instanceof FailedSignInsNotification)

    for (let attempt = 1; attempt < FAILED_PASSWORDS_PER_HOUR; attempt++) {
      const response = await wrongPassword(client, user.email, attempt)
      response.assertStatus(400)
    }
    assert.lengthOf(alerts(), 0)

    await wrongPassword(client, user.email, FAILED_PASSWORDS_PER_HOUR)
    assert.lengthOf(alerts(), 1)
    await wrongPassword(client, user.email, FAILED_PASSWORDS_PER_HOUR + 1)
    assert.lengthOf(alerts(), 1, 'once')

    // The owner still signs in.
    const login = await client
      .post('/api/v1/auth/login')
      .json({ email: user.email, password: PASSWORD })
    login.assertStatus(200)
  })

  test('a switched-off account gets nothing', async ({ client, assert }) => {
    const user = await createStaff({ password: PASSWORD, status: UserStatusEnum.INACTIVE })
    const mails = mail.fake()
    for (let attempt = 1; attempt <= FAILED_PASSWORDS_PER_HOUR; attempt++) {
      await wrongPassword(client, user.email, attempt)
    }
    assert.lengthOf(mails.mails.queued(), 0)
  })

  test('an e-mail without an account gets nothing', async ({ client, assert }) => {
    const mails = mail.fake()
    for (let attempt = 1; attempt <= FAILED_PASSWORDS_PER_HOUR; attempt++) {
      await wrongPassword(client, 'nobody-here@example.com', attempt)
    }
    assert.lengthOf(mails.mails.queued(), 0)
  })
})
