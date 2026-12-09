import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import {
  MESSAGE_CODE_ALPHABET,
  MESSAGE_CODE_LENGTH,
  VERIFIED_CLAIM_MINUTES,
  claimIsOver,
  codesIn,
  messageCode,
  typedCode,
} from '#customers/login_code'

test.group('Customer login: codes and timing', () => {
  test('message codes use only the letters and digits nobody misreads', ({ assert }) => {
    for (let index = 0; index < 50; index++) {
      const code = messageCode()
      assert.lengthOf(code, MESSAGE_CODE_LENGTH)
      assert.isTrue(
        [...code].every((char) => MESSAGE_CODE_ALPHABET.includes(char)),
        code
      )
    }
    assert.notInclude(MESSAGE_CODE_ALPHABET, '0')
    assert.notInclude(MESSAGE_CODE_ALPHABET, 'O')
  })

  test('typed codes are six digits, leading zeros kept', ({ assert }) => {
    for (let index = 0; index < 50; index++) assert.match(typedCode(), /^\d{6}$/)
  })

  test('codes in a WhatsApp text: any case, once each, only the right length', ({ assert }) => {
    assert.deepEqual(codesIn('Quero ver meus pedidos na JJ. Código: ac3d7f'), ['AC3D7F'])
    assert.deepEqual(codesIn('AC3D7F e de novo AC3D7F'), ['AC3D7F'])
    assert.deepEqual(codesIn('oi, tudo bem?'), [])
    assert.deepEqual(codesIn('ACD'), [])
    // Glued to other letters of the alphabet: every window is a candidate.
    assert.include(codesIn('VAC3D7F'), 'AC3D7F')
    assert.include(codesIn('Código:AC3D7F'), 'AC3D7F')
    // A long run is text, and a long message gives a bounded list.
    assert.deepEqual(codesIn('A'.repeat(40)), [])
    assert.isAtMost(codesIn('ACDEFG HJKMNP '.repeat(100)).length, 20)
  })

  test('a challenge is over once expired; a verified one 30 minutes after the proof', ({
    assert,
  }) => {
    const now = DateTime.fromISO('2026-12-09T12:00:00')
    const expiresAt = now.minus({ minutes: 1 })
    assert.isTrue(claimIsOver({ verifiedAt: null, expiresAt }, now))
    assert.isFalse(claimIsOver({ verifiedAt: null, expiresAt: now.plus({ minutes: 1 }) }, now))
    const verifiedAt = now.minus({ minutes: VERIFIED_CLAIM_MINUTES - 1 })
    assert.isFalse(claimIsOver({ verifiedAt, expiresAt }, now), 'proved just in time')
    assert.isTrue(
      claimIsOver(
        { verifiedAt: now.minus({ minutes: VERIFIED_CLAIM_MINUTES + 1 }), expiresAt },
        now
      )
    )
  })
})
