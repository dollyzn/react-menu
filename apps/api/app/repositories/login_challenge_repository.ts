import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  MAX_ATTEMPTS,
  type ChallengeState,
  type FirstFactor,
  type TwoFactorMethod,
} from '#security/two_factor'

type Client = TransactionClientContract

export type ChallengeRow = {
  id: string
  user_id: string
  method: TwoFactorMethod
  code_hash: string | null
  attempts: number
  sends: number
  last_sent_at: Date | null
  expires_at: Date
  consumed_at: Date | null
  first_factor: FirstFactor
}

/** The row as the pure rules (`#security/two_factor`) read it. */
export const challengeState = (row: ChallengeRow): ChallengeState => ({
  method: row.method,
  attempts: row.attempts,
  sends: row.sends,
  lastSentAt: row.last_sent_at ? new Date(row.last_sent_at) : null,
  expiresAt: new Date(row.expires_at),
})

/** Sign-ins waiting for their second step (`login_challenges`), found by the cookie's hash. */
export default class LoginChallengeRepository {
  async create(data: {
    userId: string
    tokenHash: string
    method: TwoFactorMethod
    firstFactor: FirstFactor
    expiresAt: Date
  }): Promise<ChallengeRow> {
    const [row] = await db
      .table('login_challenges')
      .insert({
        user_id: data.userId,
        token_hash: data.tokenHash,
        method: data.method,
        first_factor: data.firstFactor,
        expires_at: data.expiresAt,
        created_at: new Date(),
      })
      .returning('*')
    return row
  }

  /** The open challenge of a cookie (not used, not expired); locked inside a transaction. */
  async findOpen(tokenHash: string, trx?: Client): Promise<ChallengeRow | null> {
    const row = await (trx ?? db)
      .from('login_challenges')
      .where('token_hash', tokenHash)
      .whereNull('consumed_at')
      .where('expires_at', '>', new Date())
      .if(Boolean(trx), (query) => query.forUpdate())
      .first()
    return row ?? null
  }

  /** Like `findOpen`, but one locked by wrong codes counts as none (nothing to finish). */
  async findUsable(tokenHash: string): Promise<ChallengeRow | null> {
    const row = await db
      .from('login_challenges')
      .where('token_hash', tokenHash)
      .whereNull('consumed_at')
      .where('expires_at', '>', new Date())
      .where('attempts', '<', MAX_ATTEMPTS)
      .first()
    return row ?? null
  }

  /** A new e-mail code (the previous one stops working), counted as a send. */
  async setCode(id: string, codeHash: string, trx?: Client) {
    const [row] = await (trx ?? db)
      .from('login_challenges')
      .where('id', id)
      .update({ code_hash: codeHash, last_sent_at: new Date(), sends: db.raw('sends + 1') })
      .returning('*')
    return row as ChallengeRow
  }

  async countWrongCode(id: string, trx: Client) {
    await trx.from('login_challenges').where('id', id).increment('attempts', 1)
  }

  async consume(id: string, trx: Client) {
    await trx.from('login_challenges').where('id', id).update({ consumed_at: new Date() })
  }

  /** Sign-ins of the user still waiting for their code: none of them can finish. */
  async dropPending(userId: string, trx: Client) {
    await trx.from('login_challenges').where('user_id', userId).whereNull('consumed_at').delete()
  }
}
