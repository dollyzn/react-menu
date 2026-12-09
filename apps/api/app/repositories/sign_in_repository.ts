import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

export type SignInRow = {
  id: string
  user_id: string
  created_at: Date
  secured_at: Date | null
}

/** The account's sign-ins (`sign_ins`, ADR 0028), read by user only: they belong to one person. */
export default class SignInRepository {
  /** The devices the account signed in from since `since` (null: one that couldn't be told). */
  async devicesSince(userId: string, since: Date): Promise<(string | null)[]> {
    const rows: { device: string | null }[] = await db
      .from('sign_ins')
      .where('user_id', userId)
      .where('created_at', '>=', since)
      .distinct('device')
    return rows.map((row) => row.device)
  }

  /** Whether the account ever signed in (older rows are pruned, the last one stays). */
  async hasAny(userId: string) {
    return Boolean(await db.from('sign_ins').where('user_id', userId).select('id').first())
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
    pruneBefore: Date
  ) {
    await db.transaction(async (trx) => {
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
    })
  }

  /** The sign-in a "Não foi você?" link points to, locked (null when none). */
  async lockByAlertToken(
    tokenHash: string,
    trx: TransactionClientContract
  ): Promise<SignInRow | null> {
    return await trx
      .from('sign_ins')
      .where('alert_token_hash', tokenHash)
      .select('id', 'user_id', 'created_at', 'secured_at')
      .forUpdate()
      .first()
  }

  async markSecured(id: string, trx: TransactionClientContract) {
    await trx.from('sign_ins').where('id', id).update({ secured_at: new Date() })
  }
}
