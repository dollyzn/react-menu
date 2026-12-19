import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import StoreRole from '#enums/store_role'
import type PartnerMemberRole from '#enums/partner_member_role'
import { UserStatusEnum } from '#enums/user_status'
import type { MemberRow, Membership } from '#team/members'

type Client = TransactionClientContract

export type MemberStore = { id: string; name: string; role: StoreRole }

/**
 * Who works where (`store_user`). Notifications read active memberships only
 * (rows not switched off, `disabled_at`); the team screen reads and writes
 * every membership of one store (`...InStore`), its writes inside the
 * transaction of `StoreMemberService`, which holds the store's lock.
 */
export default class StoreMemberRepository {
  /** The store's team with each person's account and partner. */
  async listInStore(storeId: string): Promise<MemberRow[]> {
    return await db
      .from('store_user as su')
      .join('users as u', 'u.id', 'su.user_id')
      .leftJoin('store_partners as p', 'p.id', 'su.partner_id')
      .where('su.store_id', storeId)
      .select(
        'u.id',
        'u.name',
        'u.email',
        'u.avatar_url',
        'u.avatar_blur',
        'u.invite_pending',
        'u.email_verified_at',
        'u.last_seen_at',
        'u.super_user',
        'su.role',
        'su.created_at',
        'su.disabled_at',
        'su.partner_role',
        'p.id as partner_id',
        'p.name as partner_name'
      )
  }

  /** When each user's latest invite link stops working (users without one are left out). */
  async inviteExpiries(userIds: string[]): Promise<Map<string, Date>> {
    if (userIds.length === 0) return new Map()
    const rows = await db
      .from('password_reset_tokens')
      .whereIn('user_id', userIds)
      .whereNull('used_at')
      .groupBy('user_id')
      .select('user_id')
      .max('expires_at as expires_at')
    return new Map(rows.map((row) => [row.user_id, row.expires_at]))
  }

  /** The person's membership of the store (null when none); locked inside `trx`. */
  async findInStore(storeId: string, userId: string, trx?: Client): Promise<Membership | null> {
    const row = await (trx ?? db)
      .from('store_user')
      .where({ store_id: storeId, user_id: userId })
      .select('role', 'disabled_at', 'partner_id', 'partner_role')
      .if(Boolean(trx), (query) => query.forUpdate())
      .first()
    return row ?? null
  }

  /**
   * Whether the store has an active manager other than `userId`. The rows
   * are locked too: the user admin (`UserService`) changes memberships
   * without the store's lock, and a manager it removes meanwhile must not
   * count. Team writes hold the store's lock first, so they never wait on
   * each other here.
   */
  async hasOtherManagerInStore(storeId: string, userId: string, trx: Client) {
    const row = await trx
      .from('store_user')
      .where({ store_id: storeId, role: StoreRole.MANAGER })
      .whereNull('disabled_at')
      .whereNot('user_id', userId)
      .select('user_id')
      .forUpdate()
      .first()
    return Boolean(row)
  }

  async insertInStore(
    storeId: string,
    data: {
      userId: string
      role: StoreRole
      partnerId: string | null
      partnerRole: PartnerMemberRole | null
    },
    trx: Client
  ) {
    await trx.table('store_user').insert({
      user_id: data.userId,
      store_id: storeId,
      role: data.role,
      partner_id: data.partnerId,
      partner_role: data.partnerRole,
      created_at: new Date(),
      updated_at: new Date(),
    })
  }

  async updateInStore(
    storeId: string,
    userId: string,
    data: Partial<{
      role: StoreRole
      partner_id: string | null
      partner_role: PartnerMemberRole | null
      disabled_at: Date | null
      disabled_by: string | null
    }>,
    trx: Client
  ) {
    await trx
      .from('store_user')
      .where({ store_id: storeId, user_id: userId })
      .update({ ...data, updated_at: new Date() })
  }

  async deleteInStore(storeId: string, userId: string, trx: Client) {
    await trx.from('store_user').where({ store_id: storeId, user_id: userId }).delete()
  }

  /**
   * Whether the person works (access on) in a store other than `storeId`
   * that `actorId` doesn't manage: then ending their sessions is not the
   * actor's call.
   */
  async worksBeyondManager(storeId: string, userId: string, actorId: string, trx: Client) {
    const row = await trx
      .from('store_user as theirs')
      .where('theirs.user_id', userId)
      .whereNull('theirs.disabled_at')
      .whereNot('theirs.store_id', storeId)
      .whereNotExists((query) =>
        query
          .from('store_user as mine')
          .whereColumn('mine.store_id', 'theirs.store_id')
          .where({ 'mine.user_id': actorId, 'mine.role': StoreRole.MANAGER })
          .whereNull('mine.disabled_at')
      )
      .first()
    return Boolean(row)
  }

  async isSuperUser(userId: string, trx: Client) {
    const row = await trx.from('users').where('id', userId).select('super_user').first()
    return Boolean(row?.super_user)
  }

  /** The store's people; partners (ADR 0024) only when `roles` names them. */
  async memberIdsInStore(
    storeId: string,
    options: { exceptUserId?: string; roles?: StoreRole[] } = {}
  ): Promise<string[]> {
    const rows = await db
      .from('store_user')
      .where('store_id', storeId)
      .whereNull('disabled_at')
      .if(options.exceptUserId, (query) => query.whereNot('user_id', options.exceptUserId!))
      .if(
        options.roles?.length,
        (query) => query.whereIn('role', options.roles!),
        (query) => query.whereNot('role', StoreRole.PARTNER)
      )
      .select('user_id')
    return rows.map((row) => row.user_id)
  }

  /** The people of one partner of the store. */
  async partnerMemberIdsInStore(
    storeId: string,
    partnerId: string,
    options: { exceptUserId?: string; partnerRole?: PartnerMemberRole } = {}
  ): Promise<string[]> {
    const rows = await db
      .from('store_user')
      .where({ store_id: storeId, partner_id: partnerId })
      .whereNull('disabled_at')
      .if(options.exceptUserId, (query) => query.whereNot('user_id', options.exceptUserId!))
      .if(options.partnerRole, (query) => query.where('partner_role', options.partnerRole!))
      .select('user_id')
    return rows.map((row) => row.user_id)
  }

  /** The stores the person works in, by name; only those with `role` when given. */
  async storesOfUser(userId: string, role?: StoreRole): Promise<MemberStore[]> {
    return (await db
      .from('store_user as su')
      .join('stores as s', 's.id', 'su.store_id')
      .where('su.user_id', userId)
      .whereNull('su.disabled_at')
      .if(role, (query) => query.where('su.role', role!))
      .orderBy('s.name')
      .select('s.id', 's.name', 'su.role')) as MemberStore[]
  }

  /** The platform's admins (super users). */
  async superUserIds(): Promise<string[]> {
    const rows = await db
      .from('users')
      .where('super_user', true)
      .where('status', UserStatusEnum.ACTIVE)
      .select('id')
    return rows.map((row) => row.id)
  }

  /**
   * Everyone a platform announcement reaches: active accounts that work in
   * a store (any role), and the super users.
   */
  async announcementAudience(): Promise<string[]> {
    const rows = await db
      .from('users')
      .where('status', UserStatusEnum.ACTIVE)
      .where((query) =>
        query
          .where('super_user', true)
          .orWhereExists((member) =>
            member
              .from('store_user')
              .whereColumn('store_user.user_id', 'users.id')
              .whereNull('store_user.disabled_at')
          )
      )
      .select('id')
    return rows.map((row) => row.id)
  }
}
