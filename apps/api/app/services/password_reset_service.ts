import { randomBytes } from 'node:crypto'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import limiter from '@adonisjs/limiter/services/main'
import mail from '@adonisjs/mail/services/main'
import { DateTime, type DurationLike } from 'luxon'
import env from '#start/env'
import AppException from '#exceptions/app_exception'
import PasswordResetToken from '#models/password_reset_token'
import User from '#models/user'
import ResetPasswordNotification from '#mails/reset_password_notification'
import { sha256 } from '#helpers/secret_hash'
import { endSessions } from '#helpers/membership'
import LoginChallengeRepository from '#repositories/login_challenge_repository'

const TOKEN_TTL = { hours: 1 }

/**
 * "Esqueci minha senha": a single-use link by e-mail (1 hour). The answer
 * never reveals whether the e-mail has an account.
 */
@inject()
export default class PasswordResetService {
  constructor(private challenges: LoginChallengeRepository) {}

  async request(email: string, ip: string) {
    const normalized = email.trim().toLowerCase()
    const throttle = limiter.use({ requests: 5, duration: '15 min', blockDuration: '15 min' })
    // Per network and per address: no flooding someone's inbox.
    for (const key of [`reset_ip_${ip}`, `reset_email_${normalized}`]) {
      if (!(await throttle.attempt(key, () => true))) {
        throw new AppException(
          'Muitos pedidos de redefinição. Tente de novo em alguns minutos.',
          429
        )
      }
    }

    const user = await User.findByEmail(normalized)
    if (!user) return

    const url = await this.issueLink(user, TOKEN_TTL)
    await mail.sendLater(new ResetPasswordNotification({ email: user.email, name: user.name }, url))
  }

  /**
   * A single-use link to set the password (reset, or a staff invite with a
   * longer validity). Only the latest link of the user works.
   */
  async issueLink(user: User, ttl: DurationLike, options: { invite?: boolean } = {}) {
    const token = randomBytes(32).toString('base64url')
    await db.transaction(async (trx) => {
      await PasswordResetToken.query({ client: trx }).where('userId', user.id).delete()
      await PasswordResetToken.create(
        { userId: user.id, tokenHash: sha256(token), expiresAt: DateTime.now().plus(ttl) },
        { client: trx }
      )
    })
    const query = new URLSearchParams({ token, ...(options.invite ? { invite: '1' } : {}) })
    return `${env.get('FRONTEND_URL')}/app/reset-password?${query}`
  }

  /** Sets the new password and ends every session of the user. */
  async reset(token: string, password: string) {
    await db.transaction(async (trx) => {
      const record = await PasswordResetToken.query({ client: trx })
        .where('tokenHash', sha256(token))
        .whereNull('usedAt')
        .where('expiresAt', '>', DateTime.now().toSQL()!)
        .forUpdate()
        .first()
      if (!record) {
        throw new AppException(
          'Este link expirou ou já foi usado. Peça um novo em "Esqueci minha senha".',
          422,
          'E_RESET_TOKEN_INVALID'
        )
      }

      const user = await User.findOrFail(record.userId, { client: trx })
      user.password = password
      user.invitePending = false
      // The link reached them: the address is theirs (an invite is accepted this way).
      user.emailVerifiedAt ??= DateTime.now()
      await user.save()

      record.usedAt = DateTime.now()
      await record.save()
      // Like a password change: every session and trusted device ends, and a
      // sign-in started with the old password can't finish.
      await endSessions(trx, user.id)
      await this.challenges.dropPending(user.id, trx)
    })
  }
}
