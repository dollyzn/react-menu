import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { SessionRow } from '#security/sessions'

type Client = TransactionClientContract
type TokenId = string | number | bigint | BigInt

/** Where a session came from, kept when it renews. */
export type SessionOrigin = { signed_in_at: Date | null; trusted_device_id: string | null }

/**
 * A user's sessions (`auth_access_tokens`, issued by the auth package) and
 * trusted devices (`trusted_devices`). Read and written by user only: they
 * belong to one person, never to a store.
 */
export default class SessionRepository {
  /** For "Sessões ativas": where the token was issued, and since when. */
  async stamp(
    tokenId: TokenId,
    data: {
      userAgent: string | null
      ip: string
      signedInAt: Date
      trustedDeviceId: string | null
    }
  ) {
    await db.from('auth_access_tokens').where('id', String(tokenId)).update({
      user_agent: data.userAgent,
      ip_address: data.ip,
      signed_in_at: data.signedInAt,
      trusted_device_id: data.trustedDeviceId,
    })
  }

  /**
   * Claims the session's renewal: its token is cut to a short grace (the
   * renewal deletes it once the new one exists; should the process die in
   * between, it ends by itself instead of lingering) and its origin is
   * returned. Null when another request claimed it first: one conditional
   * UPDATE, so only one of them renews, and no transaction is held while the
   * new token is created.
   */
  async claimRenewal(tokenId: TokenId, graceSeconds: number): Promise<SessionOrigin | null> {
    const graceEnd = new Date(Date.now() + graceSeconds * 1000)
    const [row] = await db
      .from('auth_access_tokens')
      .where('id', String(tokenId))
      .where('expires_at', '>', graceEnd)
      .update({ expires_at: graceEnd })
      .returning(['signed_in_at', 'trusted_device_id'])
    return row ?? null
  }

  /** A renewal that failed gives the token its life back. */
  async restoreExpiry(tokenId: TokenId, expiresAt: Date) {
    await db
      .from('auth_access_tokens')
      .where('id', String(tokenId))
      .update({ expires_at: expiresAt })
  }

  async deleteToken(tokenId: TokenId) {
    await db.from('auth_access_tokens').where('id', String(tokenId)).delete()
  }

  /** The user's sessions still valid. */
  async listValid(userId: string): Promise<SessionRow[]> {
    return await db
      .from('auth_access_tokens')
      .where('tokenable_id', userId)
      .where((query) => query.whereNull('expires_at').orWhere('expires_at', '>', new Date()))
      .select(
        'id',
        'user_agent',
        'ip_address',
        'signed_in_at',
        'created_at',
        'last_used_at',
        'expires_at',
        'trusted_device_id'
      )
  }

  /** Ends one session of the user and the trust it was opened with; false when it was gone. */
  async revoke(userId: string, tokenId: number, trx: Client) {
    const row = await trx
      .from('auth_access_tokens')
      .where({ id: tokenId, tokenable_id: userId })
      .select('trusted_device_id')
      .first()
    if (!row) return false
    await trx.from('auth_access_tokens').where('id', tokenId).delete()
    // That device asks for the second step again.
    if (row.trusted_device_id) {
      await trx.from('trusted_devices').where('id', row.trusted_device_id).delete()
    }
    return true
  }

  /** Every session of the user but `currentId`, and every trusted device but the current session's. */
  async endOthers(userId: string, currentId: TokenId | undefined, trx: Client) {
    const current =
      currentId === undefined
        ? null
        : await trx
            .from('auth_access_tokens')
            .where('id', String(currentId))
            .select('trusted_device_id')
            .first()
    await trx
      .from('auth_access_tokens')
      .where('tokenable_id', userId)
      .if(currentId !== undefined, (query) => query.whereNot('id', String(currentId)))
      .delete()
    await trx
      .from('trusted_devices')
      .where('user_id', userId)
      .if(Boolean(current?.trusted_device_id), (query) =>
        query.whereNot('id', current!.trusted_device_id)
      )
      .delete()
  }

  /** The ids of the user's devices still trusted. */
  async trustedDeviceIds(userId: string) {
    const rows: { id: string }[] = await db
      .from('trusted_devices')
      .where('user_id', userId)
      .where('expires_at', '>', new Date())
      .select('id')
    return new Set(rows.map((row) => row.id))
  }

  /** This browser's trusted device for the user (by its cookie's hash), if still valid. */
  async findTrustedDevice(userId: string, tokenHash: string) {
    const row = await db
      .from('trusted_devices')
      .where({ token_hash: tokenHash, user_id: userId })
      .where('expires_at', '>', new Date())
      .select('id')
      .first()
    return (row?.id as string | undefined) ?? null
  }

  async trustDevice(
    data: { userId: string; tokenHash: string; userAgent: string | null; expiresAt: Date },
    trx: Client
  ) {
    const [row] = await trx
      .table('trusted_devices')
      .insert({
        user_id: data.userId,
        token_hash: data.tokenHash,
        user_agent: data.userAgent,
        expires_at: data.expiresAt,
        created_at: new Date(),
      })
      .returning(['id'])
    return row.id as string
  }

  /** Every trusted device of the user: each asks for the second step again. */
  async forgetDevices(userId: string, trx: Client) {
    await trx.from('trusted_devices').where('user_id', userId).delete()
  }
}
