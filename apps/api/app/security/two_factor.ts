import { randomInt } from 'node:crypto'

/** How long a sign-in waits for its second step. */
export const CHALLENGE_MINUTES = 10
/** "Confiar neste dispositivo". */
export const TRUST_DAYS = 30
/** Wrong codes on one challenge before it locks. */
export const MAX_ATTEMPTS = 5
/** E-mail codes per challenge (the first included). */
export const MAX_SENDS = 5
/** Between two e-mail codes of one challenge. */
export const RESEND_SECONDS = 60
export const RECOVERY_CODES = 10

export type TwoFactorMethod = 'email' | 'totp'
/** What passed before the second step. */
export type FirstFactor = 'password' | 'google'

/** What the login page needs for the second step. */
export type TwoFactorChallenge = {
  method: TwoFactorMethod
  /** "a•••@gmail.com" (e-mail codes only). */
  emailHint: string | null
  expiresAt: string
  /** When "Reenviar" works again (e-mail codes only). */
  resendAt: string | null
}

/** A `login_challenges` row as the rules read it. */
export type ChallengeState = {
  method: TwoFactorMethod
  attempts: number
  sends: number
  lastSentAt: Date | null
  expiresAt: Date
}

export function maskEmail(email: string) {
  const [local, domain] = email.split('@')
  return `${local.slice(0, 1)}•••@${domain}`
}

/** The login page's view of a challenge. */
export function describeChallenge(row: ChallengeState, email: string): TwoFactorChallenge {
  const byEmail = row.method === 'email'
  return {
    method: row.method,
    emailHint: byEmail ? maskEmail(email) : null,
    expiresAt: row.expiresAt.toISOString(),
    resendAt:
      byEmail && row.lastSentAt
        ? new Date(row.lastSentAt.getTime() + RESEND_SECONDS * 1000).toISOString()
        : null,
  }
}

export const LOCKED_CHALLENGE =
  'Muitas tentativas com este código. Entre de novo para receber outro.'

/**
 * Why "Reenviar" can't send another code now, or null. A challenge locked by
 * wrong codes stays locked: a new code would reset nothing.
 */
export function resendRefusal(
  row: ChallengeState,
  now: Date = new Date()
): { message: string; status: 422 | 429; code?: string } | null {
  if (row.method !== 'email') {
    return { message: 'Use o código do seu app autenticador.', status: 422 }
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    return { message: LOCKED_CHALLENGE, status: 429, code: 'E_TWO_FACTOR_LOCKED' }
  }
  if (row.sends >= MAX_SENDS) {
    return { message: 'Limite de reenvios. Entre de novo para receber outro código.', status: 429 }
  }
  if (row.lastSentAt && row.lastSentAt.getTime() + RESEND_SECONDS * 1000 > now.getTime()) {
    return { message: 'Aguarde um pouco para pedir outro código.', status: 429 }
  }
  return null
}

/** The answer to a wrong code, by the attempts left on the challenge. */
export function wrongCodeMessage(left: number) {
  if (left <= 0) return 'Código inválido. Entre de novo para receber outro.'
  return `Código inválido. Você tem mais ${left} ${left === 1 ? 'tentativa' : 'tentativas'}.`
}

/** A 6-digit e-mail code. */
export function newEmailCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}

/** "XXXX-XXXX", without look-alike characters (0/O, 1/I/L). */
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function newRecoveryCodes(count = RECOVERY_CODES) {
  return Array.from({ length: count }, () => {
    const chars = Array.from(
      { length: 8 },
      () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]
    )
    return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`
  })
}

/** How a recovery code is compared: typed in any case, with or without the dash. */
export const normalizeRecovery = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** The digits of a typed code ("123 456" → "123456"). */
export const codeDigits = (code: string) => code.replace(/\D/g, '')
