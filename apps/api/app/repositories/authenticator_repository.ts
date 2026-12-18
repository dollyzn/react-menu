import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

type Client = TransactionClientContract

const affected = (result: unknown) => Number(Array.isArray(result) ? result[0] : result)

/** The authenticator app's single-use parts: TOTP steps and recovery codes (hashed). */
export default class AuthenticatorRepository {
  /**
   * Claims a TOTP time step for the user: true only when it is newer than the
   * last one accepted. Atomic, so two sign-ins racing with one code can't both win.
   */
  async claimStep(userId: string, step: number, trx: Client) {
    const updated = await trx
      .from('users')
      .where('id', userId)
      .where((query) =>
        query.whereNull('two_factor_last_step').orWhere('two_factor_last_step', '<', step)
      )
      .update({ two_factor_last_step: step })
    return affected(updated) > 0
  }

  /** Uses a recovery code once; false when it isn't one of the user's unused codes. */
  async useRecoveryCode(userId: string, codeHash: string, trx: Client) {
    const updated = await trx
      .from('user_recovery_codes')
      .where({ user_id: userId, code_hash: codeHash })
      .whereNull('used_at')
      .update({ used_at: new Date() })
    return affected(updated) > 0
  }

  /** The user's codes become these (the old ones stop working). */
  async replaceRecoveryCodes(userId: string, codeHashes: string[], trx: Client) {
    await this.deleteRecoveryCodes(userId, trx)
    await trx.table('user_recovery_codes').multiInsert(
      codeHashes.map((codeHash) => ({
        user_id: userId,
        code_hash: codeHash,
        created_at: new Date(),
      }))
    )
  }

  async deleteRecoveryCodes(userId: string, trx: Client) {
    await trx.from('user_recovery_codes').where('user_id', userId).delete()
  }

  async recoveryCodesLeft(userId: string) {
    const row = await db
      .from('user_recovery_codes')
      .where('user_id', userId)
      .whereNull('used_at')
      .count('* as total')
      .first()
    return Number(row?.total ?? 0)
  }
}
