import { test } from '@japa/runner'
import {
  MAX_ATTEMPTS,
  MAX_SENDS,
  RECOVERY_CODES,
  codeDigits,
  describeChallenge,
  maskEmail,
  newEmailCode,
  newRecoveryCodes,
  normalizeRecovery,
  resendRefusal,
  wrongCodeMessage,
  type ChallengeState,
} from '#security/two_factor'
import { describeDevice, deviceName, presentSessions, type SessionRow } from '#security/sessions'

const CHROME_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
const SAFARI_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'

const NOW = new Date('2026-12-18T12:00:00Z')
const challenge = (overrides: Partial<ChallengeState> = {}): ChallengeState => ({
  method: 'email',
  attempts: 0,
  sends: 1,
  lastSentAt: new Date(NOW.getTime() - 61_000),
  expiresAt: new Date(NOW.getTime() + 9 * 60_000),
  ...overrides,
})

test.group('Two-factor rules', () => {
  test('the login page sees a masked address and when it may resend', ({ assert }) => {
    assert.equal(maskEmail('ana.maria@gmail.com'), 'a•••@gmail.com')
    const sentAt = new Date('2026-12-18T12:00:00Z')
    assert.deepEqual(describeChallenge(challenge({ lastSentAt: sentAt }), 'ana@x.com'), {
      method: 'email',
      emailHint: 'a•••@x.com',
      expiresAt: new Date(NOW.getTime() + 9 * 60_000).toISOString(),
      resendAt: '2026-12-18T12:01:00.000Z',
    })
    // The authenticator app: no address, nothing to resend.
    const totp = describeChallenge(challenge({ method: 'totp' }), 'ana@x.com')
    assert.isNull(totp.emailHint)
    assert.isNull(totp.resendAt)
  })

  test('a code is resent once a minute, a few times, never on a locked challenge', ({ assert }) => {
    assert.isNull(resendRefusal(challenge(), NOW))
    assert.equal(resendRefusal(challenge({ method: 'totp' }), NOW)?.status, 422)
    assert.equal(
      resendRefusal(challenge({ attempts: MAX_ATTEMPTS }), NOW)?.code,
      'E_TWO_FACTOR_LOCKED'
    )
    assert.equal(resendRefusal(challenge({ sends: MAX_SENDS }), NOW)?.status, 429)
    const tooSoon = resendRefusal(challenge({ lastSentAt: new Date(NOW.getTime() - 30_000) }), NOW)
    assert.equal(tooSoon?.message, 'Aguarde um pouco para pedir outro código.')
  })

  test('a wrong code says how many tries are left', ({ assert }) => {
    assert.equal(wrongCodeMessage(2), 'Código inválido. Você tem mais 2 tentativas.')
    assert.equal(wrongCodeMessage(1), 'Código inválido. Você tem mais 1 tentativa.')
    assert.equal(wrongCodeMessage(0), 'Código inválido. Entre de novo para receber outro.')
  })

  test('codes: six digits by e-mail, recovery codes without look-alike characters', ({
    assert,
  }) => {
    assert.match(newEmailCode(), /^\d{6}$/)
    const codes = newRecoveryCodes()
    assert.lengthOf(codes, RECOVERY_CODES)
    for (const code of codes) assert.match(code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/)
    assert.equal(normalizeRecovery('abcd-efgh'), 'ABCDEFGH')
    assert.equal(normalizeRecovery(' ABCD EFGH '), 'ABCDEFGH')
    assert.equal(codeDigits('123 456'), '123456')
  })
})

test.group('Active sessions', () => {
  test('a device reads as browser, system and kind', ({ assert }) => {
    assert.deepEqual(describeDevice(CHROME_WINDOWS), {
      browser: 'Chrome 141',
      os: 'Windows 10',
      device: 'desktop',
    })
    assert.equal(describeDevice(SAFARI_IPHONE).device, 'mobile')
    assert.deepEqual(describeDevice(null), { browser: null, os: null, device: 'desktop' })
    assert.equal(deviceName(CHROME_WINDOWS), 'Chrome 141 em Windows 10')
    assert.isNull(deviceName(undefined))
  })

  test('the current session first, then by last activity; trust only while it lasts', ({
    assert,
  }) => {
    const row = (id: number, lastUsed: string, trusted: string | null = null): SessionRow => ({
      id,
      user_agent: CHROME_WINDOWS,
      ip_address: '10.0.0.1',
      signed_in_at: null,
      created_at: new Date('2026-12-01T10:00:00Z'),
      last_used_at: new Date(lastUsed),
      expires_at: null,
      trusted_device_id: trusted,
    })
    const sessions = presentSessions(
      [
        row(1, '2026-12-10T10:00:00Z', 'kept'),
        row(2, '2026-12-17T10:00:00Z', 'expired'),
        row(3, '2026-12-05T10:00:00Z'),
      ],
      new Set(['kept']),
      '3'
    )

    assert.deepEqual(
      sessions.map((session) => session.id),
      [3, 2, 1]
    )
    assert.isTrue(sessions[0].current)
    assert.deepEqual(
      sessions.map((session) => session.trusted),
      [false, false, true]
    )
    // Never renewed: signed in when the token was created.
    assert.equal(sessions[0].signedInAt, '2026-12-01T10:00:00.000Z')
  })
})
