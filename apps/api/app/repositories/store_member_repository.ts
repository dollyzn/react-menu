import db from '@adonisjs/lucid/services/db'
import StoreRole from '#enums/store_role'
import type PartnerMemberRole from '#enums/partner_member_role'
import { UserStatusEnum } from '#enums/user_status'

export type MemberStore = { id: string; name: string; role: StoreRole }

/**
 * Who works where, as notifications read it: active memberships only
 * (`store_user` rows not switched off, `disabled_at`). Writes to the team
 * stay in `StoreMemberService`.
 */
export default class StoreMemberRepository {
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
