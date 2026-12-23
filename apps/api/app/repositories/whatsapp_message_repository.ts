import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { startingWith } from '#helpers/like'
import WhatsAppMessage, {
  CONVERSATION_KINDS,
  isAfter,
  type MessageContent,
  MessageKind,
  MessageStatus,
} from '#models/whatsapp_message'

export type NewMessage = {
  storeId: string
  orderId?: string | null
  conversationId?: string | null
  sentById?: string | null
  kind: MessageKind
  dedupKey: string
  to: string
  content: MessageContent
}

/** The statuses a message can move to `next` from (`isAfter`): a status never goes back. */
export function statusesBefore(next: MessageStatus) {
  return Object.values(MessageStatus).filter((current) => isAfter(next, current))
}

/**
 * The messages we send through a store's number (`whatsapp_messages`):
 * once per `dedup_key`; Meta's statuses only move them forward.
 */
export default class WhatsAppMessageRepository {
  /**
   * The answers a "Quero acompanhar meu pedido" message already got (keys
   * `follow:<wamid>:<order or none>`), each with its order: Meta delivering
   * the message again answers nothing twice.
   */
  async followRepliesInStore(storeId: string, wamid: string) {
    return await WhatsAppMessage.query()
      .where({ storeId, kind: MessageKind.ORDER_FOLLOW })
      // Meta delivers a message again for a day at most: the index on
      // (store, created_at) keeps this to the last days' messages.
      .where('createdAt', '>', DateTime.now().minus({ days: 2 }).toJSDate())
      .where('dedupKey', 'like', startingWith(`follow:${wamid}:`))
      .select('id', 'orderId', 'createdAt')
  }

  /**
   * The message, created at most once per key: `created` false when the key
   * was already there (a repeated change, a retried request, a second webhook).
   */
  async insertOnce(input: NewMessage) {
    const now = new Date()
    const [row] = await db
      .knexQuery()
      .table('whatsapp_messages')
      .insert({
        store_id: input.storeId,
        order_id: input.orderId ?? null,
        conversation_id: input.conversationId ?? null,
        sent_by_id: input.sentById ?? null,
        kind: input.kind,
        dedup_key: input.dedupKey,
        to: input.to,
        content: JSON.stringify(input.content),
        status: MessageStatus.QUEUED,
        created_at: now,
        updated_at: now,
      })
      .onConflict('dedup_key')
      .ignore()
      .returning('id')
    if (row) return { message: await WhatsAppMessage.findOrFail(row.id ?? row), created: true }
    return { message: await WhatsAppMessage.findBy('dedupKey', input.dedupKey), created: false }
  }

  /**
   * By id alone only where the id can't come from another store: a job's
   * payload, or a row this store's request already read (`advanceStatus`
   * after `findByWamidInStore`, `requeueIfNotSent` after the conversation's
   * `...InStore` lookup).
   */
  async find(id: string) {
    return await WhatsAppMessage.find(id)
  }

  async findByWamidInStore(storeId: string, wamid: string) {
    return await WhatsAppMessage.query().where({ storeId, wamid }).first()
  }

  /**
   * Meta's status, applied only when it moves the message forward, in one
   * conditional update: two webhooks at once ("delivered" and "read") can't
   * put a read message back to delivered. True when it moved.
   */
  async advanceStatus(
    id: string,
    next: MessageStatus,
    error: { code: number; title: string } | null = null
  ) {
    const changed = await WhatsAppMessage.query()
      .where('id', id)
      .whereIn('status', statusesBefore(next))
      .update({
        status: next,
        ...(error && { errorCode: error.code, errorTitle: error.title }),
        updatedAt: DateTime.now().toJSDate(),
      })
    return Number(Array.isArray(changed) ? changed[0] : changed) > 0
  }

  /** A message still queued fails with this reason (the job gave up). */
  async failIfQueued(id: string, reason: { code: number | null; title: string }) {
    await WhatsAppMessage.query().where({ id, status: MessageStatus.QUEUED }).update({
      status: MessageStatus.FAILED,
      errorCode: reason.code,
      errorTitle: reason.title,
      updatedAt: DateTime.now().toJSDate(),
    })
  }

  /** A failed or skipped message queued again, once: true when this call did it. */
  async requeueIfNotSent(id: string) {
    const changed = await WhatsAppMessage.query()
      .where('id', id)
      .whereIn('status', [MessageStatus.FAILED, MessageStatus.SKIPPED])
      .update({ status: MessageStatus.QUEUED, errorCode: null, errorTitle: null })
    return Number(Array.isArray(changed) ? changed[0] : changed) > 0
  }

  /** The panel's log: the store's last messages, the conversations' left out (ADR 0030). */
  async recentInStore(storeId: string, limit: number) {
    return await WhatsAppMessage.query()
      .where('storeId', storeId)
      .whereNotIn('kind', CONVERSATION_KINDS)
      .preload('order', (order) => order.select('id', 'number', 'customerName'))
      .orderBy('createdAt', 'desc')
      .limit(limit)
  }

  /** Today's (business day) messages of the log per status. */
  async todayCountsInStore(storeId: string) {
    const startOfDay = DateTime.now().setZone(BUSINESS_TIMEZONE).startOf('day')
    const counts = await db
      .from('whatsapp_messages')
      .where('store_id', storeId)
      .whereNotIn('kind', CONVERSATION_KINDS)
      .where('created_at', '>=', startOfDay.toJSDate())
      .groupBy('status')
      .select('status')
      .count('* as total')
    return Object.fromEntries(
      Object.values(MessageStatus).map((status) => [
        status,
        Number(counts.find((row) => row.status === status)?.total ?? 0),
      ])
    ) as Record<MessageStatus, number>
  }
}
