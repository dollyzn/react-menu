import { DateTime } from 'luxon'
import StoreRole from '#enums/store_role'
import type PartnerMemberRole from '#enums/partner_member_role'
import { ONLINE_WINDOW_MS } from '#helpers/user_activity'

/** A `store_user` row joined with its user and partner, as the team list reads it. */
export type MemberRow = {
  id: string
  name: string | null
  email: string
  avatar_url: string | null
  avatar_blur: string | null
  invite_pending: boolean
  email_verified_at: Date | null
  last_seen_at: Date | null
  super_user: boolean
  role: StoreRole
  created_at: Date
  disabled_at: Date | null
  partner_role: PartnerMemberRole | null
  partner_id: string | null
  partner_name: string | null
}

export type StoreMember = {
  id: string
  name: string | null
  email: string
  avatarUrl: string | null
  avatarBlur: string | null
  role: StoreRole
  since: string
  invitePending: boolean
  /** When the pending invite's link stops working (null: no invite pending). */
  inviteExpiresAt: string | null
  emailVerified: boolean
  online: boolean
  lastSeenAt: string | null
  /** Access to this store switched off by a manager (null: active). */
  disabledAt: string | null
  /** Platform admin: always has access, can't be switched off here. */
  superUser: boolean
  /** Role `partner`: the partner they work for, and their role inside it. */
  partner: { id: string; name: string } | null
  partnerRole: PartnerMemberRole | null
}

/** A membership as the team's rules read it. */
export type Membership = {
  role: StoreRole
  disabled_at: Date | null
  partner_id: string | null
  partner_role: PartnerMemberRole | null
}

const ROLE_ORDER = [StoreRole.MANAGER, StoreRole.ATTENDANT, StoreRole.KITCHEN, StoreRole.PARTNER]

const iso = (value: Date | null | undefined) => (value ? DateTime.fromJSDate(value).toISO()! : null)

/**
 * The team list: managers first, then attendants, kitchen and partners, by
 * name within each role. Online = seen in the last ONLINE_WINDOW_MS, and
 * never while the access is switched off.
 */
export function presentMembers(
  rows: MemberRow[],
  inviteExpiry: Map<string, Date>,
  now: number = Date.now()
): StoreMember[] {
  const onlineSince = now - ONLINE_WINDOW_MS
  return rows
    .map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      avatarUrl: row.avatar_url,
      avatarBlur: row.avatar_blur,
      role: row.role,
      since: iso(row.created_at)!,
      invitePending: row.invite_pending,
      inviteExpiresAt: iso(row.invite_pending ? inviteExpiry.get(row.id) : null),
      emailVerified: Boolean(row.email_verified_at),
      online:
        !row.disabled_at &&
        Boolean(row.last_seen_at) &&
        new Date(row.last_seen_at!).getTime() >= onlineSince,
      lastSeenAt: iso(row.last_seen_at),
      disabledAt: iso(row.disabled_at),
      superUser: row.super_user,
      partner: row.partner_id ? { id: row.partner_id, name: row.partner_name ?? '' } : null,
      partnerRole: row.partner_role ?? null,
    }))
    .sort(
      (a, b) =>
        ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) ||
        (a.name ?? a.email).localeCompare(b.name ?? b.email, 'pt-BR')
    )
}

/**
 * Whether changing this membership (role, removal, access off) may leave the
 * store without an active manager: then another one must remain.
 */
export const holdsManagement = (membership: Membership) =>
  membership.role === StoreRole.MANAGER && !membership.disabled_at

/**
 * The role and partner a change asks for, against the current ones: null
 * when nothing changes (a repeated save answers success without writing).
 * `partnerId` undefined keeps the current partner when the role stays
 * `partner`.
 */
export function roleChange(
  current: Membership,
  wanted: {
    role: StoreRole
    partnerId?: string
    newPartner?: boolean
    partnerRole?: PartnerMemberRole
  },
  defaultPartnerRole: PartnerMemberRole
): { partnerRole: PartnerMemberRole | null; keepsPartner: boolean } | null {
  const toPartner = wanted.role === StoreRole.PARTNER
  const partnerRole = toPartner
    ? (wanted.partnerRole ?? current.partner_role ?? defaultPartnerRole)
    : null
  const keepsPartner =
    toPartner &&
    current.role === StoreRole.PARTNER &&
    !wanted.newPartner &&
    (!wanted.partnerId || wanted.partnerId === current.partner_id)
  const same =
    current.role === wanted.role &&
    partnerRole === current.partner_role &&
    (!toPartner || keepsPartner)
  return same ? null : { partnerRole, keepsPartner }
}
