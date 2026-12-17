import db from '@adonisjs/lucid/services/db'
import type { UIMessage } from 'ai'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import AssistantConversation from '#models/assistant_conversation'

/**
 * A request's hold on its conversation: the value of `busy_until`. Only the
 * request holding that exact value extends it, saves the answer or frees
 * it, so one that outlived its lease never touches a newer one's.
 */
export type Lease = { until: Date }

const rowsOf = (updated: unknown) => Number(Array.isArray(updated) ? updated.length : updated)

const leaseEnd = (seconds: number) => DateTime.now().plus({ seconds }).toJSDate()

/** Pipo's conversations: one person's, in one store. */
export default class AssistantConversationRepository {
  /** Another person's or another store's conversation doesn't exist for you (404). */
  async findOwnInStore(storeId: string, userId: string, id: string) {
    const row = await AssistantConversation.query().where({ id, storeId, userId }).first()
    if (!row) throw new AppException('Conversa não encontrada.', 404, 'E_NOT_FOUND')
    return row
  }

  /** The person's last conversations in the store, without their messages. */
  async listOwnInStore(storeId: string, userId: string) {
    return await AssistantConversation.query()
      .where({ storeId, userId })
      .whereNotNull('title')
      .orderBy('updatedAt', 'desc')
      .limit(30)
      .select('id', 'title', 'updatedAt')
  }

  /** Creates the empty conversation of this id; one already there (anyone's) stays as it is. */
  async createOnce(id: string, owner: { storeId: string; userId: string }) {
    const now = new Date()
    await db
      .table('assistant_conversations')
      .insert({
        id,
        store_id: owner.storeId,
        user_id: owner.userId,
        ui_messages: '[]',
        created_at: now,
        updated_at: now,
      })
      .onConflict('id')
      .ignore()
  }

  /** Takes the conversation for one request; null while another one has it. */
  async claim(id: string, seconds: number): Promise<Lease | null> {
    const until = leaseEnd(seconds)
    const updated = await db
      .from('assistant_conversations')
      .where('id', id)
      .where((query) => query.whereNull('busy_until').orWhere('busy_until', '<', new Date()))
      .update({ busy_until: until })
    return rowsOf(updated) > 0 ? { until } : null
  }

  async extend(id: string, lease: Lease, seconds: number) {
    const until = leaseEnd(seconds)
    const updated = await this.#held(id, lease).update({ busy_until: until })
    if (rowsOf(updated) > 0) lease.until = until
  }

  async release(id: string, lease: Lease) {
    await this.#held(id, lease).update({ busy_until: null })
  }

  /** Saves the messages of the request holding the lease; false when it no longer does. */
  async saveMessages(id: string, lease: Lease, messages: UIMessage[]) {
    const updated = await this.#held(id, lease).update({
      ui_messages: JSON.stringify(messages),
      updated_at: new Date(),
    })
    return rowsOf(updated) > 0
  }

  /**
   * Keeps the follow-ups in the last answer's metadata, unless a new request
   * took the conversation meanwhile (its own save would overwrite them anyway).
   */
  async keepSuggestions(id: string, messageId: string, suggestions: string[]) {
    await db.transaction(async (trx) => {
      const row = await AssistantConversation.query({ client: trx })
        .where('id', id)
        .forUpdate()
        .first()
      if (!row || (row.busyUntil && row.busyUntil > DateTime.now())) return
      const last = row.uiMessages.at(-1)
      if (last?.id !== messageId) return
      last.metadata = { ...(last.metadata as object), suggestions }
      row.uiMessages = [...row.uiMessages]
      await row.useTransaction(trx).save()
    })
  }

  #held(id: string, lease: Lease) {
    return db.from('assistant_conversations').where('id', id).where('busy_until', lease.until)
  }
}
