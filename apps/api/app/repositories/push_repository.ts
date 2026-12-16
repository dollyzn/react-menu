import db from '@adonisjs/lucid/services/db'
import PushRegistration from '#models/push_registration'

/**
 * Where web push goes: the staff's browsers (`push_registrations`, one row
 * per Firebase Installation ID, owned by the last account that registered
 * it) and the customers' browsers waiting for an order
 * (`order_push_subscriptions`, keyed by the order: customers have no
 * account).
 */
export default class PushRepository {
  /**
   * An atomic upsert: the browser may send the same FID twice at once (the
   * explicit call and Firebase's onRegistered), and find-then-insert raced
   * into a unique violation. Registering it from another account moves it.
   */
  async registerForUser(userId: string, fid: string) {
    const now = new Date()
    await db
      .knexQuery()
      .table('push_registrations')
      .insert({ user_id: userId, fid, created_at: now, updated_at: now })
      .onConflict('fid')
      .merge({ user_id: userId, updated_at: now })
  }

  async unregisterForUser(userId: string, fid: string) {
    await PushRegistration.query().where({ userId, fid }).delete()
  }

  async isRegisteredForUser(userId: string, fid: string) {
    return Boolean(await PushRegistration.query().where({ userId, fid }).select('id').first())
  }

  async fidsOfUser(userId: string) {
    const rows = await PushRegistration.query().where('userId', userId).select('fid')
    return rows.map((row) => row.fid)
  }

  /** Installations FCM no longer knows, whoever they belonged to. */
  async forgetFids(fids: string[]) {
    if (fids.length === 0) return
    await PushRegistration.query().whereIn('fid', fids).delete()
  }

  /** A customer's browser asks to be told about the order. Repeating it is harmless. */
  async subscribeToOrder(orderId: string, fid: string) {
    await db
      .knexQuery()
      .table('order_push_subscriptions')
      .insert({ order_id: orderId, fid, created_at: new Date() })
      .onConflict(['order_id', 'fid'])
      .ignore()
  }

  async unsubscribeFromOrder(orderId: string, fid: string) {
    await db.from('order_push_subscriptions').where({ order_id: orderId, fid }).delete()
  }

  async orderHasSubscriptions(orderId: string) {
    const row = await db
      .from('order_push_subscriptions')
      .where('order_id', orderId)
      .select('id')
      .first()
    return Boolean(row)
  }

  async fidsOfOrder(orderId: string): Promise<string[]> {
    const rows = await db.from('order_push_subscriptions').where('order_id', orderId).select('fid')
    return rows.map((row) => row.fid as string)
  }

  /** Some of the order's browsers (FCM forgot them), or all of them (the order is over). */
  async forgetOrderFids(orderId: string, fids?: string[]) {
    await db
      .from('order_push_subscriptions')
      .where('order_id', orderId)
      .if(fids, (query) => query.whereIn('fid', fids!))
      .delete()
  }
}
