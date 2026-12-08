import { createHash, randomBytes } from 'node:crypto'
import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import limiter from '@adonisjs/limiter/services/main'
import db from '@adonisjs/lucid/services/db'
import mail from '@adonisjs/mail/services/main'
import { DateTime } from 'luxon'
import env from '#start/env'
import AppException from '#exceptions/app_exception'
import User from '#models/user'
import { UserStatusEnum } from '#enums/user_status'
import FailedSignInsNotification from '#mails/failed_sign_ins_notification'
import NewSignInNotification from '#mails/new_sign_in_notification'
import PasswordGuessedNotification from '#mails/password_guessed_notification'
import ResetPasswordNotification from '#mails/reset_password_notification'
import type { SignInPlace } from '#mails/sign_in_place'
import { countryOf } from '#security/geoip'
import { KNOWN_DEVICE_DAYS, deviceKey, isUnfamiliarSignIn } from '#security/sign_in_device'
import PasswordResetService from '#services/password_reset_service'

/** How long the "Não foi você?" link of a new-sign-in e-mail works. */
const SECURE_LINK_DAYS = 7
/** Wrong passwords on one account in an hour, from any IP, before alert 3. */
export const FAILED_PASSWORDS_PER_HOUR = 20

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

/**
 * "Não foi você?" links of the e2e run, readable by the e2e hook route only
 * when E2E_TEST_HOOKS is on (never in production: the app refuses to boot).
 */
export const e2eSecureLinks = new Map<string, string>()

type Request = Pick<HttpContext, 'request'>['request']

/**
 * Security e-mails about the account's sign-ins (ADR 0028). None can be
 * turned off, so they are mails, not notification templates. Sending one is
 * best effort: a failure is logged and never fails the sign-in.
 *
 * 1. New sign-in: a session opened on a device not used in 90 days, with a
 *    "Não foi você?" link that ends every session (`secure`).
 * 2. Password guessed: the second step was locked by wrong codes.
 * 3. Failed passwords: many wrong passwords on the account in an hour.
 */
@inject()
export default class SecurityAlertService {
  constructor(private passwordResets: PasswordResetService) {}

  /** Alert 1, after a session opened (password or Google, any second step). Not for renewals. */
  async signedIn(user: User, request: Request) {
    try {
      await this.recordSignIn(user, request)
    } catch (error) {
      logger.error({ err: error, userId: user.id }, 'could not record the sign-in')
    }
  }

  private async recordSignIn(user: User, request: Request) {
    const place = await this.placeOf(request)
    const cutoff = DateTime.now().minus({ days: KNOWN_DEVICE_DAYS }).toJSDate()
    const known: { device: string | null }[] = await db
      .from('sign_ins')
      .where('user_id', user.id)
      .where('created_at', '>=', cutoff)
      .distinct('device')
    // Older rows go as the user signs in, but the last one stays: an account
    // back after months isn't mistaken for a first sign-in.
    const signedInBefore =
      known.length > 0 || Boolean(await db.from('sign_ins').where('user_id', user.id).first())
    const alert = isUnfamiliarSignIn({
      device: place.device,
      knownDevices: known.map((row) => row.device),
      signedInBefore,
    })
    const token = alert ? randomBytes(32).toString('base64url') : null

    await db.transaction(async (trx) => {
      await trx.table('sign_ins').insert({
        user_id: user.id,
        device: place.device,
        user_agent: request.header('user-agent')?.slice(0, 512) ?? null,
        ip_address: place.ip,
        country: place.country,
        alert_token_hash: token ? sha256(token) : null,
        created_at: place.at,
      })
      await trx.from('sign_ins').where('user_id', user.id).where('created_at', '<', cutoff).delete()
    })

    if (token) {
      const url = `${env.get('FRONTEND_URL')}/app/secure-account?${new URLSearchParams({ token })}`
      if (env.get('E2E_TEST_HOOKS')) e2eSecureLinks.set(user.email.toLowerCase(), url)
      await mail.sendLater(new NewSignInNotification(this.recipient(user), place, url))
    }
  }

  /**
   * "Não foi você?": ends every session of the account, its trusted devices
   * and any sign-in waiting for its code, then e-mails a password reset link.
   * An authenticator app turned on since that sign-in is turned off too (with
   * its recovery codes): the intruder knew the password and may have set up
   * their own, which would let them back in and lock the owner out.
   * The link works without a session and only protects, so a forwarded one
   * can at most sign the person out. Using it again answers success.
   */
  async secure(token: string) {
    const userId = await db.transaction(async (trx) => {
      const row = await trx
        .from('sign_ins')
        .where('alert_token_hash', sha256(token))
        .forUpdate()
        .first()
      const expired =
        row && DateTime.fromJSDate(row.created_at).plus({ days: SECURE_LINK_DAYS }) < DateTime.now()
      if (!row || (expired && !row.secured_at)) {
        throw new AppException(
          'Este link expirou. Entre e use "Sair dos outros aparelhos" em Configurações, ou troque a senha em "Esqueci minha senha".',
          422,
          'E_SECURE_LINK_INVALID'
        )
      }
      if (row.secured_at) return null

      await trx.from('sign_ins').where('id', row.id).update({ secured_at: new Date() })
      await trx.from('auth_access_tokens').where('tokenable_id', row.user_id).delete()
      await trx.from('trusted_devices').where('user_id', row.user_id).delete()
      await trx
        .from('login_challenges')
        .where('user_id', row.user_id)
        .whereNull('consumed_at')
        .delete()
      await trx.from('users').where('id', row.user_id).update({ two_factor_pending_secret: null })
      const appSinceThen = await trx
        .from('users')
        .where('id', row.user_id)
        .where('two_factor_enabled_at', '>=', row.created_at)
        .update({
          two_factor_secret: null,
          two_factor_enabled_at: null,
          two_factor_last_step: null,
        })
      if (Number(appSinceThen) > 0) {
        await trx.from('user_recovery_codes').where('user_id', row.user_id).delete()
      }
      return row.user_id as string
    })
    if (!userId) return

    const user = await User.findOrFail(userId)
    const url = await this.passwordResets.issueLink(user, { hours: 1 })
    await mail.sendLater(new ResetPasswordNotification(this.recipient(user), url))
  }

  /** Alert 2: a challenge of this user was just locked by wrong codes. Once a day. */
  async passwordGuessed(userId: string, request: Request) {
    try {
      const place = await this.placeOf(request)
      await this.oncePerDay(`security_alert_guessed_${userId}`, async () => {
        const user = await User.findOrFail(userId)
        await mail.sendLater(
          new PasswordGuessedNotification(this.recipient(user), place, this.settingsUrl())
        )
      })
    } catch (error) {
      logger.error({ err: error, userId }, 'could not send the password-guessed alert')
    }
  }

  /**
   * Alert 3: counts a wrong password for this e-mail across every IP (the
   * login limit is per IP and e-mail, so an attack spread over many IPs gets
   * past it). The account is never locked: that would let anyone keep a
   * member out. Once a day, and only for e-mails with an account.
   */
  async wrongPassword(email: string, request: Request) {
    try {
      const counter = limiter.use({ requests: FAILED_PASSWORDS_PER_HOUR, duration: '1 hour' })
      const { consumed } = await counter.increment(`login_fail_account_${email.toLowerCase()}`)
      if (consumed !== FAILED_PASSWORDS_PER_HOUR) return
      const place = await this.placeOf(request)
      await this.oncePerDay(`security_alert_failed_${email.toLowerCase()}`, async () => {
        const user = await User.findByEmail(email)
        // A switched-off account can't sign in: nothing for its owner to do.
        if (user?.status !== UserStatusEnum.ACTIVE) return
        await mail.sendLater(
          new FailedSignInsNotification(
            this.recipient(user),
            FAILED_PASSWORDS_PER_HOUR,
            place,
            this.settingsUrl()
          )
        )
      })
    } catch (error) {
      logger.error({ err: error }, 'could not count the failed password')
    }
  }

  private async placeOf(request: Request): Promise<SignInPlace> {
    const ip = request.ip()
    return {
      device: deviceKey(request.header('user-agent')),
      ip,
      country: await countryOf(ip),
      at: new Date(),
    }
  }

  /** Runs `send` once in 24 hours per key; a failed send gives the slot back. */
  private async oncePerDay(key: string, send: () => Promise<void>) {
    const daily = limiter.use({ requests: 1, duration: '24 hours' })
    await daily.attempt(key, async () => {
      try {
        await send()
      } catch (error) {
        await daily.delete(key)
        throw error
      }
    })
  }

  private recipient(user: User) {
    return { email: user.email, name: user.name }
  }

  private settingsUrl() {
    return `${env.get('FRONTEND_URL')}/app/settings`
  }
}
