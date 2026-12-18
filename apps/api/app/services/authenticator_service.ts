import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import * as OTPAuth from 'otpauth'
import AppException from '#exceptions/app_exception'
import { assertOwnPassword } from '#helpers/own_password'
import { sha256 } from '#helpers/secret_hash'
import type User from '#models/user'
import AuthenticatorRepository from '#repositories/authenticator_repository'
import SessionRepository from '#repositories/session_repository'
import { codeDigits, newRecoveryCodes, normalizeRecovery } from '#security/two_factor'

const ISSUER = 'React Menu'
const PERIOD = 30

/**
 * The authenticator app (TOTP via `otpauth`) of the signed-in user and its
 * recovery codes. Until it is set up, sign-ins get an e-mail code.
 */
@inject()
export default class AuthenticatorService {
  constructor(
    private codes: AuthenticatorRepository,
    private sessions: SessionRepository
  ) {}

  private totp(secret: string, label: string) {
    return new OTPAuth.TOTP({
      issuer: ISSUER,
      label,
      algorithm: 'SHA1',
      digits: 6,
      period: PERIOD,
      secret: OTPAuth.Secret.fromBase32(secret),
    })
  }

  /** The settings card: on or off, since when, recovery codes left. */
  async status(user: User) {
    return {
      enabled: user.twoFactorEnabled,
      enabledAt: user.twoFactorEnabledAt?.toISO() ?? null,
      recoveryCodesLeft: user.twoFactorEnabled ? await this.codes.recoveryCodesLeft(user.id) : 0,
    }
  }

  /** A new secret to scan; it only takes effect once `enable` gets a code from it. */
  async setup(user: User, password: string) {
    // A session left open must not be enough to tie the account to someone
    // else's phone (and lock the owner out).
    await assertOwnPassword(user, password)
    if (user.twoFactorEnabled) {
      throw new AppException('O app autenticador já está configurado.', 409)
    }
    const secret = new OTPAuth.Secret({ size: 20 }).base32
    user.twoFactorPendingSecret = secret
    await user.save()
    return { secret, uri: this.totp(secret, user.email).toString() }
  }

  /** Turns TOTP on with the first code; returns the recovery codes (shown once). */
  async enable(user: User, code: string) {
    const secret = user.twoFactorPendingSecret
    if (!secret) throw new AppException('Comece a configuração de novo.', 409)
    const step = this.matchStep(secret, user.email, code)
    if (step === null) {
      throw new AppException(
        'Código inválido. Confira o horário do celular e tente de novo.',
        422,
        'E_TWO_FACTOR_INVALID'
      )
    }
    return await db.transaction(async (trx) => {
      user.useTransaction(trx)
      user.merge({
        twoFactorSecret: secret,
        twoFactorPendingSecret: null,
        twoFactorEnabledAt: DateTime.now(),
        twoFactorLastStep: step,
      })
      await user.save()
      return await this.newRecoveryCodes(user, trx)
    })
  }

  /** Back to e-mail codes. Needs the password; trusted devices are forgotten. */
  async disable(user: User, password: string) {
    await assertOwnPassword(user, password)
    await db.transaction(async (trx) => {
      user.useTransaction(trx)
      user.merge({
        twoFactorSecret: null,
        twoFactorPendingSecret: null,
        twoFactorEnabledAt: null,
        twoFactorLastStep: null,
      })
      await user.save()
      await this.codes.deleteRecoveryCodes(user.id, trx)
      await this.sessions.forgetDevices(user.id, trx)
    })
  }

  /** New recovery codes (the old ones stop working); needs a current TOTP code. */
  async regenerateRecoveryCodes(user: User, code: string) {
    if (!user.twoFactorEnabled) throw new AppException('O app autenticador não está ativo.', 409)
    return await db.transaction(async (trx) => {
      if (!(await this.checkCode(user, code, trx))) {
        throw new AppException('Código inválido.', 422, 'E_TWO_FACTOR_INVALID')
      }
      return await this.newRecoveryCodes(user, trx)
    })
  }

  /** A TOTP code of the user's app, used once (a replayed code fails). */
  async checkCode(user: User, code: string, trx: TransactionClientContract) {
    if (!user.twoFactorSecret) return false
    const step = this.matchStep(user.twoFactorSecret, user.email, code)
    if (step === null || !(await this.codes.claimStep(user.id, step, trx))) return false
    user.twoFactorLastStep = step
    return true
  }

  /** A recovery code of the user, used once. */
  async useRecoveryCode(user: User, code: string, trx: TransactionClientContract) {
    if (!user.twoFactorEnabled) return false
    return await this.codes.useRecoveryCode(user.id, sha256(normalizeRecovery(code)), trx)
  }

  private async newRecoveryCodes(user: User, trx: TransactionClientContract) {
    const codes = newRecoveryCodes()
    await this.codes.replaceRecoveryCodes(
      user.id,
      codes.map((code) => sha256(normalizeRecovery(code))),
      trx
    )
    return codes
  }

  /** The time step the code belongs to (±1 step of clock drift), or null. */
  private matchStep(secret: string, label: string, code: string) {
    const delta = this.totp(secret, label).validate({ token: codeDigits(code), window: 1 })
    if (delta === null) return null
    return Math.floor(Date.now() / 1000 / PERIOD) + delta
  }
}
