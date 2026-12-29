import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import { BaseModel, belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import PaymentAttemptStatus from '#enums/payment_attempt_status'
import PaymentMethod from '#enums/payment_method'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { decimal } from '#helpers/columns'
import Order from '#models/order'
import PaymentOrder from '#models/payment_order'
import Store from '#models/store'

/** One attempt to pay an order through a gateway: online (Pix or card) or on a card machine. */
export default class Payment extends BaseModel {
  @column({ isPrimary: true })
  declare id: string

  /** Null: a card machine charge for several orders (`shares`, ADR 0031). */
  @column()
  declare orderId: string | null

  @column()
  declare storeId: string

  @column()
  declare gateway: string

  @column()
  declare method: PaymentMethod

  @column()
  declare gatewayPaymentId: string | null

  @column()
  declare status: PaymentAttemptStatus

  @column()
  declare statusDetail: string | null

  @column(decimal)
  declare amount: number

  /** Card fee the customer paid on top (online checkout); not part of `amount`. */
  @column(decimal)
  declare fee: number

  @column()
  declare pixQrCode: string | null

  @column()
  declare pixTicketUrl: string | null

  /** Pix: when the QR code expires. Card in a 3-D Secure challenge: its deadline. */
  @column.dateTime()
  declare expiresAt: DateTime | null

  /** 3-D Secure: the bank's challenge page while the payer must confirm. */
  @column()
  declare challengeUrl: string | null

  /** Card machine (Point) the attempt was sent to. */
  @column()
  declare pointTerminalId: string | null

  /** Typed by the customer at the payment step; receipts are sent there. */
  @column()
  declare payerEmail: string | null

  @column.dateTime()
  declare receiptSentAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @belongsTo(() => Order)
  declare order: BelongsTo<typeof Order>

  @belongsTo(() => Store)
  declare store: BelongsTo<typeof Store>

  /** A charge for several orders: each one's part of it. */
  @hasMany(() => PaymentOrder)
  declare shares: HasMany<typeof PaymentOrder>

  /**
   * The charge still waiting on a card machine for the order, if any (its own
   * or one for several orders, `orderId` null): pending and within its time
   * (Mercado Pago drops it after; `SettlePointCharge` closes it).
   */
  static waitingOnMachine(orderId: string, client?: TransactionClientContract) {
    return Payment.query({ client })
      .where({ method: PaymentMethod.POINT, status: PaymentAttemptStatus.PENDING })
      .where((query) =>
        query
          .where('orderId', orderId)
          .orWhereHas('shares', (shares) => shares.where('orderId', orderId))
      )
      .where('expiresAt', '>', DateTime.now().toSQL()!)
      .orderBy('createdAt', 'desc')
      .first()
  }

  /** The charge for several orders (ADR 0031) that has this one and still waits, if any. */
  static waitingInBatch(orderId: string, client?: TransactionClientContract) {
    return Payment.query({ client })
      .where({ method: PaymentMethod.POINT, status: PaymentAttemptStatus.PENDING })
      .whereNull('orderId')
      .whereHas('shares', (shares) => shares.where('orderId', orderId))
      .where('expiresAt', '>', DateTime.now().toSQL()!)
      .first()
  }

  /** Which of these orders have a charge of their own waiting on a card machine (one query for a list). */
  static async ordersWithChargeWaiting(orderIds: string[]) {
    if (orderIds.length === 0) return new Set<string>()
    const rows = await Payment.query()
      .whereIn('orderId', orderIds)
      .where({ method: PaymentMethod.POINT, status: PaymentAttemptStatus.PENDING })
      .where('expiresAt', '>', DateTime.now().toSQL()!)
      .select('orderId')
    return new Set(rows.map((row) => row.orderId!))
  }

  /**
   * The charge waiting on this card machine of the store, if any (a machine
   * takes one at a time).
   */
  static waitingOnTerminal(storeId: string, terminalId: string) {
    return Payment.query()
      .where({
        storeId,
        method: PaymentMethod.POINT,
        status: PaymentAttemptStatus.PENDING,
        pointTerminalId: terminalId,
      })
      .where('expiresAt', '>', DateTime.now().toSQL()!)
      .first()
  }

  /**
   * 409 `E_CHARGE_WAITING` while a charge for the order waits on a card
   * machine: it was sent for the order as it is, so the order can't change
   * (or go) until that charge ends. `message` says what to do first.
   */
  static async assertNoChargeWaiting(
    orderId: string,
    client: TransactionClientContract | undefined,
    message: string
  ) {
    if (await Payment.waitingOnMachine(orderId, client)) {
      throw new AppException(message, 409, 'E_CHARGE_WAITING')
    }
  }
}
