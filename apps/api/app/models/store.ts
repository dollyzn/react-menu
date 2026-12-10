import { DateTime } from 'luxon'
import { decimal } from '#helpers/columns'
import { BaseModel, beforeSave, column, computed, hasMany, manyToMany } from '@adonisjs/lucid/orm'
import encryption from '@adonisjs/core/services/encryption'
import type { HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import StoreStatus from '../enums/store_status.js'
import Category from './category.js'
import Addon from './addon.js'
import User from './user.js'
import db from '@adonisjs/lucid/services/db'
import { availability, type OpeningInterval } from '#helpers/opening_hours'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import type { PointPaymentType } from '#payments/point'
import type { AssistantModelChoice, AssistantProvider } from '@react-menu/contracts'

export type AssistantKeys = Partial<Record<AssistantProvider, string>>

const encryptNullable = (value: string | null) => (value ? encryption.encrypt(value) : null)
const decryptNullable = (value: string | null) =>
  value ? (encryption.decrypt<string>(value) ?? null) : null

export default class Store extends BaseModel {
  @column({ isPrimary: true })
  declare id: string

  @column()
  declare name: string

  @column()
  declare status: StoreStatus

  @column()
  declare address: string | null

  @column()
  declare instagramUrl: string | null

  @column()
  declare ifoodUrl: string | null

  @column()
  declare bannerUrl: string | null

  /** Blurred previews (data URLs) of the banner and the logo, shown while they load. */
  @column()
  declare bannerBlur: string | null

  @column()
  declare photoUrl: string | null

  @column()
  declare photoBlur: string | null

  @column()
  declare slug: string

  @column()
  declare isDefault: boolean

  @column()
  declare phone: string | null

  @column()
  declare description: string | null

  /** The fixed estimate, used until the kitchen has a pace (`#kitchen/wait_estimate`). */
  @column()
  declare pickupEtaMinutes: number

  /** Minutes of frying after the kitchen marks a pastry done, added to every estimate. */
  @column()
  declare fryMinutes: number

  /** An order in the queue or being made this long without moving stands out (null: off). */
  @column()
  declare stalledAfterMinutes: number | null

  @column()
  declare inventoryEnabled: boolean

  @column()
  declare counterPaymentEnabled: boolean

  /** Later orders the kitchen may pull identical pastries from (0 = arrival order). */
  @column()
  declare kitchenBatchLookahead: number

  /** How much attendants may take off an order by hand, percent of its subtotal (ADR 0029). */
  @column()
  declare attendantDiscountLimit: number

  /** Encrypted at rest with APP_KEY; never serialized. */
  @column({ serializeAs: null, prepare: encryptNullable, consume: decryptNullable })
  declare mercadoPagoAccessToken: string | null

  @column({ serializeAs: null, prepare: encryptNullable, consume: decryptNullable })
  declare mercadoPagoWebhookSecret: string | null

  /** Card installments offered at checkout (1 = à vista only). */
  @column()
  declare maxInstallments: number

  /** Online checkout: the customer pays the card fee on top (percent per type below). */
  @column()
  declare cardFeeEnabled: boolean

  @column(decimal)
  declare cardCreditFeePercent: number

  @column(decimal)
  declare cardDebitFeePercent: number

  /** Public key for the card form (Card Payment Brick); safe to expose. */
  @column()
  declare mercadoPagoPublicKey: string | null

  /**
   * Store assistant: the API key of each provider the store connected
   * ({ anthropic?, openai?, google? }), encrypted at rest with APP_KEY as one
   * value; never serialized (`assistantProviders` says which exist).
   */
  @column({
    serializeAs: null,
    prepare: (value: AssistantKeys | null) =>
      value && Object.keys(value).length ? encryption.encrypt(JSON.stringify(value)) : null,
    consume: (value: string | null) =>
      value ? (JSON.parse(encryption.decrypt<string>(value) ?? '{}') as AssistantKeys) : {},
  })
  declare assistantKeys: AssistantKeys

  /** The models offered in the chat, in the panel's order. */
  @column({ prepare: (value: AssistantModelChoice[]) => JSON.stringify(value ?? []) })
  declare assistantModels: AssistantModelChoice[]

  /** The model a new conversation starts with ("openai:gpt-6.2-sol"). */
  @column()
  declare assistantDefaultModel: string | null

  /** Card machine (Point): what it offers (credit_card, debit_card, qr). */
  @column({ prepare: (value: PointPaymentType[]) => JSON.stringify(value ?? []) })
  declare pointPaymentTypes: PointPaymentType[]

  /** Card machine: credit installments the POS may pick (1 = à vista). */
  @column()
  declare pointMaxInstallments: number

  /** Card machine: prints the receipt. */
  @column()
  declare pointPrintTicket: boolean

  /**
   * Card machine: a POS order charged on it waits for the approval before
   * it reaches the kitchen (off: it goes at once and is charged meanwhile).
   */
  @column()
  declare pointKitchenAfterPayment: boolean

  /** Opens and closes by itself following `openingHours`. */
  @column()
  declare scheduleEnabled: boolean

  /** A week of intervals ("HH:mm", business timezone); see #helpers/opening_hours. */
  @column({ prepare: (value: OpeningInterval[]) => JSON.stringify(value ?? []) })
  declare openingHours: OpeningInterval[]

  /** "Close now" on a schedule: closed until this moment, then the schedule again. */
  @column.dateTime()
  declare closedUntil: DateTime | null

  /** Open right now (status, schedule and "close now" together). */
  availabilityAt(now: DateTime = DateTime.now()) {
    return availability(this, now, BUSINESS_TIMEZONE)
  }

  @computed()
  get isOpen() {
    return this.availabilityAt().isOpen
  }

  @computed()
  get closesAt() {
    return this.availabilityAt().closesAt?.toISO() ?? null
  }

  @computed()
  get opensAt() {
    return this.availabilityAt().opensAt?.toISO() ?? null
  }

  @computed()
  get mercadoPagoEnabled() {
    return Boolean(this.mercadoPagoAccessToken)
  }

  /** Providers with a saved key. */
  @computed()
  get assistantProviders() {
    return (Object.keys(this.assistantKeys ?? {}) as AssistantProvider[]).filter(
      (provider) => this.assistantKeys[provider]
    )
  }

  /** The models whose provider has a key: the ones the chat can use. */
  usableAssistantModels() {
    return (this.assistantModels ?? []).filter((model) => this.assistantKeys?.[model.provider])
  }

  @computed()
  get assistantEnabled() {
    return this.usableAssistantModels().length > 0
  }

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @hasMany(() => Category)
  declare categories: HasMany<typeof Category>

  @hasMany(() => Addon)
  declare addons: HasMany<typeof Addon>

  /** Pivot `role`: StoreRole of each member. */
  @manyToMany(() => User, { pivotColumns: ['role'] })
  declare users: ManyToMany<typeof User>

  @beforeSave()
  public static async ensureSingleDefault(store: Store) {
    if (store.isDefault && store.$dirty.isDefault) {
      await Store.query({ client: store.$trx })
        .where('isDefault', true)
        .if(store.$isPersisted, (query) => query.whereNot('id', store.id))
        .update({ isDefault: false })
    }
  }

  /** One more menu visit this hour (a single row per store/hour/platform). */
  public async incrementViews(platform: 'mobile' | 'desktop') {
    await db.rawQuery(
      `insert into store_view_counts (store_id, hour, platform, count)
       values (?, date_trunc('hour', now()), ?, 1)
       on conflict (store_id, hour, platform)
       do update set count = store_view_counts.count + 1`,
      [this.id, platform]
    )
  }
}
