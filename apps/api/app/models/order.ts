import { DateTime } from 'luxon'
import { BaseModel, belongsTo, column, computed, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import type OrderChannel from '#enums/order_channel'
import CancelRequestStatus from '#enums/cancel_request_status'
import type OrderStatus from '#enums/order_status'
import type PaymentMethod from '#enums/payment_method'
import type CounterPaymentMethod from '#enums/counter_payment_method'
import type PaymentStatus from '#enums/payment_status'
import { decimal } from '#helpers/columns'
import Customer from '#models/customer'
import OrderItem from '#models/order_item'
import OrderReceipt from '#models/order_receipt'
import OrderStatusHistory from '#models/order_status_history'
import Store from '#models/store'
import StorePartner from '#models/store_partner'
import PartnerSettlement from '#models/partner_settlement'
import OrderCancelRequest from '#models/order_cancel_request'
import User from '#models/user'

export default class Order extends BaseModel {
  @column({ isPrimary: true })
  declare id: string

  @column()
  declare storeId: string

  /** Sequential per store and business day. */
  @column()
  declare number: number

  @column.date()
  declare businessDate: DateTime

  @column()
  declare customerId: string | null

  @column()
  declare customerName: string

  @column()
  declare customerPhone: string | null

  @column()
  declare channel: OrderChannel

  @column()
  declare status: OrderStatus

  @column()
  declare paymentMethod: PaymentMethod

  @column()
  declare paymentStatus: PaymentStatus

  /** Counter orders: how the cashier recorded the payment (null until paid, and on older orders). */
  @column()
  declare counterMethod: CounterPaymentMethod | null

  /** When the payment was recorded (null on orders paid before this was kept). */
  @column.dateTime()
  declare paidAt: DateTime | null

  /** Who recorded a counter payment (null for online and card machine payments). */
  @column()
  declare paidById: string | null

  /**
   * "Pagar depois" (fiado): the customer settles it another day. Handed over
   * without a payment; open until it is paid (the managers' list).
   */
  @column.dateTime()
  declare payLaterAt: DateTime | null

  /** Who sent it as "pagar depois" (the list shows the name). */
  @column({ serializeAs: null })
  declare payLaterById: string | null

  /** Sold by a partner (channel `partner`, ADR 0024). */
  @column()
  declare partnerId: string | null

  /** The partner's commission, worked out when it was placed (snapshot). */
  @column(decimal)
  declare commissionAmount: number | null

  /** The partner handed it to their customer (after the store handed it to them). */
  @column.dateTime()
  declare partnerDeliveredAt: DateTime | null

  @column({ serializeAs: null })
  declare partnerDeliveredById: string | null

  /** The commission was paid in this settlement (null: still to pay). */
  @column()
  declare partnerSettlementId: string | null

  @column({ serializeAs: null })
  declare mercadoPagoPreferenceId: string | null

  @column({ serializeAs: null })
  declare mercadoPagoPaymentId: string | null

  @column(decimal)
  declare subtotal: number

  /** `subtotal` − `couponDiscount` − `manualDiscount` + `surcharge` (ADR 0029). */
  @column(decimal)
  declare total: number

  /** The coupon it used (null after the coupon is deleted: `couponCode` stays). */
  @column()
  declare couponId: string | null

  /** The coupon's code when it was placed. */
  @column()
  declare couponCode: string | null

  /** What the coupon took off the subtotal. */
  @column(decimal)
  declare couponDiscount: number

  /** What the staff took off by hand (POS or board), after the coupon. */
  @column(decimal)
  declare manualDiscount: number

  @column()
  declare manualDiscountReason: string | null

  @column({ serializeAs: null })
  declare manualDiscountById: string | null

  /** What the staff added by hand (packaging, a service fee), after the discounts. */
  @column(decimal)
  declare surcharge: number

  @column()
  declare surchargeReason: string | null

  @column({ serializeAs: null })
  declare surchargeById: string | null

  /**
   * What was received so far (the sum of its receipts). Paid when it covers
   * the total; items added to a paid order leave the rest to receive.
   */
  @column(decimal)
  declare amountPaid: number

  @column()
  declare notes: string | null

  /** Unguessable id for the public tracking page. */
  @column()
  declare publicToken: string

  @column()
  declare createdById: string | null

  /** Key of the request that created it; never serialized. */
  @column({ serializeAs: null })
  declare idempotencyKey: string | null

  @column.dateTime({ serializeAs: null })
  declare stockConsumedAt: DateTime | null

  @column.dateTime()
  declare readyAt: DateTime | null

  /** Its last status change or kitchen progress: "Parado há N min" on the board. */
  @column.dateTime()
  declare movedAt: DateTime | null

  /** When the customer's browsers were told it is ready (once per `readyAt`). */
  @column.dateTime({ serializeAs: null })
  declare readyNotifiedAt: DateTime | null

  /** The customer asked for WhatsApp notices at checkout (ADR 0025). */
  @column({ serializeAs: null })
  declare whatsappOptIn: boolean

  /**
   * Notices asked first: `asked` (the "received" notice asked; nothing more
   * until "Sim"), `yes` or `no` (their answer); null: never asked, every
   * notice goes.
   */
  @column({ serializeAs: null })
  declare whatsappNotices: 'asked' | 'yes' | 'no' | null

  /** When they answered: it opens the 24-hour window (free-text notices). */
  @column.dateTime({ serializeAs: null })
  declare whatsappAnsweredAt: DateTime | null

  @column.dateTime()
  declare completedAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @belongsTo(() => User, { foreignKey: 'paidById' })
  declare paidBy: BelongsTo<typeof User>

  /** Who gave the manual discount (the detail shows the name). */
  @belongsTo(() => User, { foreignKey: 'manualDiscountById' })
  declare manualDiscountBy: BelongsTo<typeof User>

  /** Who added the surcharge (the detail shows the name). */
  @belongsTo(() => User, { foreignKey: 'surchargeById' })
  declare surchargeBy: BelongsTo<typeof User>

  @belongsTo(() => User, { foreignKey: 'payLaterById' })
  declare payLaterBy: BelongsTo<typeof User>

  @belongsTo(() => StorePartner, { foreignKey: 'partnerId' })
  declare partner: BelongsTo<typeof StorePartner>

  @belongsTo(() => PartnerSettlement, { foreignKey: 'partnerSettlementId', serializeAs: null })
  declare partnerSettlement: BelongsTo<typeof PartnerSettlement>

  /** Loaded with the pending one only (the staff's lists); shown as `cancelRequest`. */
  @hasMany(() => OrderCancelRequest, { serializeAs: null })
  declare cancelRequests: HasMany<typeof OrderCancelRequest>

  /** A cancellation waiting for a manager (when `cancelRequests` was loaded). */
  @computed()
  get cancelRequest() {
    if (!this.$preloaded.cancelRequests) return undefined
    const pending = this.cancelRequests.find(
      (request) => request.status === CancelRequestStatus.PENDING
    )
    return pending ? pending.present() : null
  }

  @belongsTo(() => Store)
  declare store: BelongsTo<typeof Store>

  @belongsTo(() => Customer)
  declare customer: BelongsTo<typeof Customer>

  @hasMany(() => OrderItem)
  declare items: HasMany<typeof OrderItem>

  @hasMany(() => OrderStatusHistory)
  declare history: HasMany<typeof OrderStatusHistory>

  @hasMany(() => OrderReceipt)
  declare receipts: HasMany<typeof OrderReceipt>

  /** Everything taken off the subtotal: the coupon and the manual discount. */
  @computed()
  get discount() {
    return Math.round(((this.couponDiscount ?? 0) + (this.manualDiscount ?? 0)) * 100) / 100
  }

  /** Still to receive: what was added after it was paid, or all of it. */
  @computed()
  get amountDue() {
    return Math.max(0, Math.round((this.total - (this.amountPaid ?? 0)) * 100) / 100)
  }
}
