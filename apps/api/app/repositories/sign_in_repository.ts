import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

export type SignInRow = {
  id: string
  user_id: string
  created_at: Date
  secured_at: Date | null
  reset_sent_at: Date | null
}

type Client = TransactionClientContract

/** The account's sign-ins (`sign_ins`, ADR 0028), read by user only: they belong to one person. */
export default class SignInRepository {
  /** The devices the account signed in from since `since` (null: one that couldn't be told). */
  async devicesSince(userId: string, since: Date, trx: Client): Promise<(string | null)[]> {
    const rows: { device: string | null }[] = await trx
      .from('sign_ins')
      .where('user_id', userId)
      .where('created_at', '>=', since)
      .distinct('device')
    return rows.map((row) => row.device)
  }

  /** Whether the account ever signed in (older rows are pruned, the last one stays). */
  async hasAny(userId: string, trx: Client) {
    return Boolean(await trx.from('sign_ins').where('user_id', userId).select('id').first())
  }

  /**
   * Runs `work` in a transaction holding the account's sign-in lock, so two
   * sign-ins at once from a new device read and record one after the other
   * (one alert, not two).
   */
  async lockedForUser<T>(userId: string, work: (trx: Client) => Promise<T>) {
    return await db.transaction(async (trx) => {
      await trx.rawQuery('SELECT pg_advisory_xact_lock(hashtext(?))', [`sign_ins:${userId}`])
      return await work(trx)
    })
  }

  /** Records a sign-in and prunes the account's rows older than `pruneBefore`. */
  async record(
    row: {
      userId: string
      device: string | null
      userAgent: string | null
      ip: string | null
      country: string | null
      alertTokenHash: string | null
      at: Date
    },
    pruneBefore: Date,
    trx: Client
  ) {
    await trx.table('sign_ins').insert({
      user_id: row.userId,
      device: row.device,
      user_agent: row.userAgent,
      ip_address: row.ip,
      country: row.country,
      alert_token_hash: row.alertTokenHash,
      created_at: row.at,
    })
    await trx
      .from('sign_ins')
      .where('user_id', row.userId)
      .where('created_at', '<', pruneBefore)
      .delete()
  }

  /** The sign-in a "Não foi você?" link points to, locked (null when none). */
  async lockByAlertToken(tokenHash: string, trx: Client): Promise<SignInRow | null> {
    return await trx
      .from('sign_ins')
      .where('alert_token_hash', tokenHash)
      .select('id', 'user_id', 'created_at', 'secured_at', 'reset_sent_at')
      .forUpdate()
      .first()
  }

  async markSecured(id: string, trx: Client) {
    await trx.from('sign_ins').where('id', id).update({ secured_at: new Date() })
  }

  /** The reset e-mail after "Não foi você?" is on its way. */
  async markResetSent(id: string) {
    await db.from('sign_ins').where('id', id).update({ reset_sent_at: new Date() })
  }
}
