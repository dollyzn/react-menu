import { randomBytes } from 'node:crypto'
import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import limiter from '@adonisjs/limiter/services/main'
import mail from '@adonisjs/mail/services/main'
import { DateTime } from 'luxon'
import env from '#start/env'
import AppException from '#exceptions/app_exception'
import SignInCodeNotification from '#mails/sign_in_code_notification'
import User from '#models/user'
import { markEmailVerified } from '#helpers/user_activity'
import { codeHmac, sameHash, sha256 } from '#helpers/secret_hash'
import LoginChallengeRepository, {
  challengeState,
  type ChallengeRow,
} from '#repositories/login_challenge_repository'
import SessionRepository from '#repositories/session_repository'
import AuthenticatorService from '#services/authenticator_service'
import SecurityAlertService from '#services/security_alert_service'
import { deviceName } from '#security/sessions'
import {
  CHALLENGE_MINUTES,
  LOCKED_CHALLENGE,
  MAX_ATTEMPTS,
  TRUST_DAYS,
  codeDigits,
  describeChallenge,
  newEmailCode,
  resendRefusal,
  wrongCodeMessage,
  type FirstFactor,
  type TwoFactorChallenge,
  type TwoFactorMethod,
} from '#security/two_factor'

export type { FirstFactor, TwoFactorChallenge } from '#security/two_factor'

/** Cookie with the token of a sign-in waiting for its second step. */
const CHALLENGE_COOKIE = 'two_factor_challenge'
/** Cookie of a device trusted for TRUST_DAYS ("Confiar neste dispositivo"). */
const TRUST_COOKIE = 'trusted_device'
/** Per user, whatever the browser or IP: sign-ins that reach the second step… */
const STARTS_PER_15_MIN = () => env.get('TWO_FACTOR_START_LIMIT', 10)
/** …and wrong codes across all of their challenges. */
const FAILURES_PER_HOUR = () => env.get('TWO_FACTOR_FAILURE_LIMIT', 10)

type Ctx = Pick<HttpContext, 'request' | 'response'>

/**
 * E-mail codes of the e2e run, readable by the e2e hook route only when
 * E2E_TEST_HOOKS is on (never in production: the app refuses to boot).
 */
export const e2eCodes = new Map<string, string>()

/**
 * The second step of a sign-in. After the first factor (password or Google)
 * the API opens a challenge: a TOTP code when the user set up an
 * authenticator app (`AuthenticatorService`), otherwise a 6-digit code by
 * e-mail. A trusted device skips it.
 */
@inject()
export default class TwoFactorService {
  constructor(
    private challenges: LoginChallengeRepository,
    private sessions: SessionRepository,
    private authenticator: AuthenticatorService,
    private alerts: SecurityAlertService
  ) {}

  /**
   * After the first factor. Returns the trusted device when this browser
   * has one for the user (the caller signs in right away), otherwise opens
   * the challenge and sets its cookie.
   */
  async start(
    user: User,
    ctx: Ctx,
    firstFactor: FirstFactor = 'password'
  ): Promise<{ trustedDeviceId: string } | { challenge: TwoFactorChallenge }> {
    const trustToken = ctx.request.cookie(TRUST_COOKIE)
    const trusted = trustToken
      ? await this.sessions.findTrustedDevice(user.id, sha256(trustToken))
      : null
    if (trusted) return { trustedDeviceId: trusted }

    // A right password opens a challenge (and e-mails a code): without this,
    // whoever has the password could loop it for fresh attempts and flood
    // the inbox.
    try {
      await limiter
        .use({ requests: STARTS_PER_15_MIN(), duration: '15 min' })
        .consume(`two_factor_start_${user.id}`)
    } catch {
      throw new AppException(
        'Muitas tentativas de login. Tente de novo em alguns minutos.',
        429,
        'E_TWO_FACTOR_TOO_MANY'
      )
    }

    const token = randomBytes(32).toString('base64url')
    const method: TwoFactorMethod = user.twoFactorEnabled ? 'totp' : 'email'
    let row = await this.challenges.create({
      userId: user.id,
      tokenHash: sha256(token),
      method,
      firstFactor,
      expiresAt: DateTime.now().plus({ minutes: CHALLENGE_MINUTES }).toJSDate(),
    })

    ctx.response.cookie(CHALLENGE_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: app.inProduction,
      maxAge: CHALLENGE_MINUTES * 60,
    })
    if (method === 'email') {
      const code = newEmailCode()
      row = await this.challenges.setCode(row.id, codeHmac(row.id, code))
      await this.mailCode(user, code, ctx)
    }
    return { challenge: describeChallenge(challengeState(row), user.email) }
  }

  /** Who the pending second step is for (refused like `verify` when there's none). */
  async pendingUser(ctx: Ctx) {
    const row = await this.findChallenge(ctx)
    return await User.findOrFail(row.user_id)
  }

  /** The pending challenge of this browser (the login page after Google). */
  async current(ctx: Ctx) {
    return await this.describe(await this.findChallenge(ctx))
  }

  /**
   * The challenge waiting in this browser, or null: none, expired, or locked
   * by too many wrong codes (nothing the person could finish).
   */
  async pending(ctx: Ctx) {
    const token = ctx.request.cookie(CHALLENGE_COOKIE)
    const row = token ? await this.challenges.findUsable(sha256(token)) : null
    return row ? await this.describe(row) : null
  }

  /**
   * Checks the code of the pending challenge: the e-mail code, the TOTP
   * code, or a recovery code ("recovery"). Returns the user to sign in and,
   * with `remember`, a new trusted device for this browser.
   */
  async verify(ctx: Ctx, input: { code: string; recovery?: boolean; remember?: boolean }) {
    const failures = limiter.use({
      requests: FAILURES_PER_HOUR(),
      duration: '1 hour',
      blockDuration: '1 hour',
    })
    const result = await db.transaction(async (trx) => {
      const row = await this.findChallenge(ctx, trx)
      const failuresKey = `two_factor_fail_${row.user_id}`
      if (
        (await failures.isBlocked(failuresKey)) ||
        (await failures.remaining(failuresKey)) === 0
      ) {
        throw new AppException(
          'Muitos códigos errados nesta conta. Tente de novo mais tarde.',
          429,
          'E_TWO_FACTOR_LOCKED'
        )
      }
      if (row.attempts >= MAX_ATTEMPTS) {
        throw new AppException(LOCKED_CHALLENGE, 429, 'E_TWO_FACTOR_LOCKED')
      }
      const found = await User.findOrFail(row.user_id, { client: trx })
      const ok = input.recovery
        ? await this.authenticator.useRecoveryCode(found, input.code, trx)
        : row.method === 'totp'
          ? await this.authenticator.checkCode(found, input.code, trx)
          : Boolean(row.code_hash) &&
            sameHash(row.code_hash!, codeHmac(row.id, codeDigits(input.code)))

      if (!ok) {
        // Counted in the committed transaction; the error comes after it.
        await this.challenges.countWrongCode(row.id, trx)
        await failures.consume(failuresKey).catch(() => undefined)
        return {
          ok: false as const,
          left: MAX_ATTEMPTS - row.attempts - 1,
          userId: row.user_id,
          firstFactor: row.first_factor,
          accountLocked: (await failures.remaining(failuresKey)) === 0,
        }
      }

      await this.challenges.consume(row.id, trx)
      // A code read from the inbox proves the address.
      if (row.method === 'email' && !input.recovery) await markEmailVerified(found.id, trx)
      const trust = input.remember ? await this.trust(found, ctx, trx) : null
      return { ok: true as const, user: found, trustedDeviceId: trust }
    })
    if (!result.ok) {
      // Locked by this wrong code after a right password (alert 2, ADR
      // 0028). After Google no password was typed: nothing to tell.
      if (result.firstFactor === 'password' && (result.left <= 0 || result.accountLocked)) {
        await this.alerts.passwordGuessed(result.userId, ctx.request)
      }
      throw new AppException(wrongCodeMessage(result.left), 422, 'E_TWO_FACTOR_INVALID', {
        attemptsLeft: result.left,
      })
    }
    ctx.response.clearCookie(CHALLENGE_COOKIE)
    return { user: result.user, trustedDeviceId: result.trustedDeviceId }
  }

  /**
   * A new e-mail code for the pending challenge (once a minute, a few times).
   * The row is locked, so parallel requests can't all pass the limits, and a
   * challenge locked by wrong codes stays locked (attempts are not reset).
   */
  async resend(ctx: Ctx) {
    const { user, row, code } = await db.transaction(async (trx) => {
      const open = await this.findChallenge(ctx, trx)
      const refusal = resendRefusal(challengeState(open))
      if (refusal) throw new AppException(refusal.message, refusal.status, refusal.code)
      const fresh = newEmailCode()
      return {
        user: await User.findOrFail(open.user_id, { client: trx }),
        row: await this.challenges.setCode(open.id, codeHmac(open.id, fresh), trx),
        code: fresh,
      }
    })
    await this.mailCode(user, code, ctx)
    return describeChallenge(challengeState(row), user.email)
  }

  private async mailCode(user: User, code: string, ctx: Ctx) {
    if (env.get('E2E_TEST_HOOKS')) e2eCodes.set(user.email.toLowerCase(), code)
    await mail.sendLater(
      new SignInCodeNotification({ email: user.email, name: user.name }, code, {
        minutes: CHALLENGE_MINUTES,
        device: deviceName(ctx.request.header('user-agent')),
        ip: ctx.request.ip(),
      })
    )
  }

  private async findChallenge(ctx: Ctx, trx?: TransactionClientContract) {
    const token = ctx.request.cookie(CHALLENGE_COOKIE)
    const row = token ? await this.challenges.findOpen(sha256(token), trx) : null
    if (!row) {
      throw new AppException(
        'Este acesso expirou. Entre de novo com seu e-mail e senha.',
        410,
        'E_TWO_FACTOR_EXPIRED'
      )
    }
    return row
  }

  private async describe(row: ChallengeRow) {
    const user = await User.findOrFail(row.user_id)
    return describeChallenge(challengeState(row), user.email)
  }

  /** "Confiar neste dispositivo": a trusted device and its 30-day cookie. */
  private async trust(user: User, ctx: Ctx, trx: TransactionClientContract) {
    const token = randomBytes(32).toString('base64url')
    const id = await this.sessions.trustDevice(
      {
        userId: user.id,
        tokenHash: sha256(token),
        userAgent: ctx.request.header('user-agent')?.slice(0, 512) ?? null,
        expiresAt: DateTime.now().plus({ days: TRUST_DAYS }).toJSDate(),
      },
      trx
    )
    ctx.response.cookie(TRUST_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: app.inProduction,
      maxAge: `${TRUST_DAYS} days`,
    })
    return id
  }
}
