import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import hash from '@adonisjs/core/services/hash'
import encryption from '@adonisjs/core/services/encryption'
import { compose } from '@adonisjs/core/helpers'
import { BaseModel, belongsTo, column, computed, hasMany, manyToMany } from '@adonisjs/lucid/orm'
import { withAuthFinder } from '@adonisjs/auth/mixins/lucid'
import { DbAccessTokensProvider } from '@adonisjs/auth/access_tokens'
import Role from '#models/role'
import Permission from '#models/permission'
import type { BelongsTo, HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import type { UserStatusEnum } from '#enums/user_status'
import StoreRole from '#enums/store_role'
import type PartnerMemberRole from '#enums/partner_member_role'
import PushRegistration from '#models/push_registration'
import UserSocialAccount from '#models/user_social_account'
import Store from './store.js'
import { sameText } from '#helpers/like'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

/**
 * Lifetime of an access token and of the auth cookie that carries it. Used
 * again after half of it (7 days), the session renews for another 14.
 */
export const SESSION_TTL = '14 days'

const encryptNullable = (value: string | null) => (value ? encryption.encrypt(value) : null)
const decryptNullable = (value: string | null) =>
  value ? (encryption.decrypt<string>(value) ?? null) : null

const AuthFinder = withAuthFinder(() => hash.use('scrypt'), {
  uids: ['email'],
  passwordColumnName: 'password',
})

/** A person's place in a store: role and, for a partner's people, which partner. */
export type StoreMembership = {
  role: StoreRole
  partnerId: string | null
  partnerRole: PartnerMemberRole | null
}

export default class User extends compose(BaseModel, AuthFinder) {
  public static table = 'users'

  @column({ isPrimary: true })
  declare id: string

  @column()
  declare roleId: number

  @column()
  declare name: string | null

  @computed()
  public get firstName() {
    return this.name?.split(' ')?.[0] || null
  }

  @column()
  declare email: string

  @column()
  declare phone: string | null

  @column({ serializeAs: null })
  declare password: string

  @column()
  declare avatarUrl: string | null

  /** Blurred preview of the uploaded avatar (data URL), shown while it loads. */
  @column()
  declare avatarBlur: string | null

  /** TOTP secret (base32), encrypted at rest with APP_KEY; never serialized. */
  @column({ serializeAs: null, prepare: encryptNullable, consume: decryptNullable })
  declare twoFactorSecret: string | null

  /** A secret shown during setup, waiting for its first code. */
  @column({ serializeAs: null, prepare: encryptNullable, consume: decryptNullable })
  declare twoFactorPendingSecret: string | null

  @column.dateTime({ serializeAs: null })
  declare twoFactorEnabledAt: DateTime | null

  /** The last TOTP time step accepted: a code works only once. */
  @column({ serializeAs: null })
  declare twoFactorLastStep: number | null

  /** An authenticator app is set up (otherwise sign-ins get an e-mail code). */
  @computed()
  get twoFactorEnabled() {
    return Boolean(this.twoFactorEnabledAt)
  }

  @column()
  declare status: UserStatusEnum

  @column()
  declare superUser: boolean

  /** Invited to a store and hasn't set a password or signed in yet. */
  @column()
  declare invitePending: boolean

  /** Proved they read this inbox (invite/reset link, e-mail code, Google). */
  @column.dateTime()
  declare emailVerifiedAt: DateTime | null

  /** Last authenticated activity (the panel pings while open); see presence.ts. */
  @column.dateTime({ serializeAs: null })
  declare lastSeenAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @belongsTo(() => Role)
  declare role: BelongsTo<typeof Role>

  @hasMany(() => PushRegistration)
  declare pushRegistrations: HasMany<typeof PushRegistration>

  @hasMany(() => UserSocialAccount)
  declare socialAccounts: HasMany<typeof UserSocialAccount>

  /**
   * Pivot `role`: StoreRole of the user in each store, including stores the
   * managers switched off for them (`disabled_at`). Access checks use
   * `activeStores`.
   */
  @manyToMany(() => Store, { pivotColumns: ['role', 'disabled_at'] })
  declare stores: ManyToMany<typeof Store>

  /** The stores the user can work in (`stores` minus the switched-off ones). */
  @manyToMany(() => Store, {
    pivotTable: 'store_user',
    pivotColumns: ['role', 'partner_role'],
    onQuery: (query) => query.whereNullPivot('disabled_at'),
  })
  declare activeStores: ManyToMany<typeof Store>

  async can(access: string): Promise<boolean> {
    if (this.superUser) return true

    await (this as User).load('role', (query) => {
      query.preload('permissions')
    })

    return (
      this.role?.permissions?.some((permission: Permission) => permission.name === access) ?? false
    )
  }

  /** A member of the store (its access not switched off), or a super user. */
  async hasStoreAccess(storeId: string): Promise<boolean> {
    return (await this.storeMembership(storeId)) !== null
  }

  /** The user's role in a store; super users act as managers everywhere. */
  async storeRole(storeId: string): Promise<StoreRole | null> {
    const membership = await this.storeMembership(storeId)
    return membership?.role ?? null
  }

  /**
   * Role in a store and, for a partner (ADR 0024), the partner they work
   * for. Super users act as managers everywhere.
   */
  storeMembership(storeId: string): Promise<StoreMembership | null> {
    // One read per store for this instance, which lives for one request (the
    // signed-in user): storeAccess, the role guards and the controllers ask it
    // in turn. A failed read isn't kept.
    let membership = this.memberships.get(storeId)
    if (!membership) {
      membership = this.readMembership(storeId)
      membership.catch(() => this.memberships.delete(storeId))
      this.memberships.set(storeId, membership)
    }
    return membership
  }

  private memberships = new Map<string, Promise<StoreMembership | null>>()

  private async readMembership(storeId: string): Promise<StoreMembership | null> {
    if (this.superUser) return { role: StoreRole.MANAGER, partnerId: null, partnerRole: null }

    const row = await db
      .from('store_user')
      .where({ user_id: this.id, store_id: storeId })
      .whereNull('disabled_at')
      .select('role', 'partner_id', 'partner_role')
      .first()

    return row
      ? {
          role: row.role as StoreRole,
          partnerId: row.partner_id ?? null,
          partnerRole: (row.partner_role as PartnerMemberRole | null) ?? null,
        }
      : null
  }

  static accessTokens = DbAccessTokensProvider.forModel(User, { expiresIn: SESSION_TTL })

  /**
   * The account of an e-mail, ignoring case (never ILIKE: "j_doe@x" would
   * find "jxdoe@x"). Every lookup by e-mail goes through here: sign-in with
   * a provider, password reset, adding a member.
   */
  static findByEmail(email: string, options?: { client?: TransactionClientContract }) {
    return User.query(options)
      .whereRaw(...sameText('email', email.trim()))
      .first()
  }
}
