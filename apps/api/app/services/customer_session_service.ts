import { randomBytes } from 'node:crypto'
import { inject } from '@adonisjs/core'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import { maskPhone } from '#helpers/phone'
import { sha256 } from '#helpers/secret_hash'
import CustomerSession from '#models/customer_session'
import type Store from '#models/store'
import { publicOrderSummary } from '#orders/public_order'
import CustomerRepository from '#repositories/customer_repository'
import OrderRepository from '#repositories/order_repository'

const SESSION_DAYS = 90
/** Orders the history shows. */
const HISTORY_LIMIT = 30

const newToken = () => `cs_${randomBytes(32).toString('base64url')}`

/**
 * A verified phone's order history in one store (ADR 0025), held by a device
 * with the `Customer-Token` header: 90 days, renewed by use. Opened by
 * `CustomerLoginService` once the phone is proven.
 */
@inject()
export default class CustomerSessionService {
  constructor(
    private customers: CustomerRepository,
    private orders: OrderRepository
  ) {}

  /** A new session for the phone; the token goes to the browser once. */
  async open(storeId: string, phone: string, trx: TransactionClientContract) {
    const token = newToken()
    const session = await CustomerSession.create(
      {
        storeId,
        phone,
        tokenHash: sha256(token),
        expiresAt: DateTime.now().plus({ days: SESSION_DAYS }),
      },
      { client: trx }
    )
    return { session, token }
  }

  /** The same session with a new token (the answer that carried the old one got lost); null when it ended. */
  async reissue(storeId: string, sessionId: string) {
    const session = await CustomerSession.query()
      .where({ id: sessionId, storeId })
      .where('expiresAt', '>', DateTime.now().toSQL()!)
      .first()
    if (!session) return null
    const token = newToken()
    session.tokenHash = sha256(token)
    await session.save()
    return { session, token }
  }

  /** The session behind a `Customer-Token`, renewed by use (90 days from the last day used). */
  async find(storeId: string, token: string | null | undefined) {
    if (!token) return null
    const session = await CustomerSession.query()
      .where({ storeId, tokenHash: sha256(token) })
      .where('expiresAt', '>', DateTime.now().toSQL()!)
      .first()
    if (!session) return null
    const now = DateTime.now()
    if (!session.lastUsedAt || session.lastUsedAt < now.minus({ days: 1 })) {
      session.lastUsedAt = now
      session.expiresAt = now.plus({ days: SESSION_DAYS })
      await session.save()
    }
    return session
  }

  /** "Meus pedidos": the store's orders of the phone, counter ones too, newest first. */
  async history(store: Store, token: string | null | undefined) {
    const session = await this.find(store.id, token)
    if (!session) {
      throw new AppException(
        'Entre de novo para ver seus pedidos.',
        401,
        'E_CUSTOMER_TOKEN_INVALID'
      )
    }
    const orders = await this.orders.findByCustomersInStore(
      store.id,
      this.customers.idsByPhoneInStore(store.id, session.phone),
      HISTORY_LIMIT
    )
    return {
      customer: await this.customerOf(store.id, session.phone),
      orders: orders.map((order) => publicOrderSummary(order, store)),
    }
  }

  /** "Sair" on the history: the session ends (repeating it is harmless). */
  async signOut(storeId: string, token: string | null | undefined) {
    if (!token) return
    await CustomerSession.query()
      .where({ storeId, tokenHash: sha256(token) })
      .delete()
  }

  /** The name the store knows the phone by (the newest), and the phone masked. */
  async customerOf(storeId: string, phone: string) {
    const customer = await this.customers.latestByPhoneInStore(storeId, phone)
    return { name: customer?.name ?? null, phone: maskPhone(phone) }
  }
}
