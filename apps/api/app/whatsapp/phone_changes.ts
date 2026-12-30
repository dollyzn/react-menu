import redis from '@adonisjs/redis/services/main'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  changedContent,
  changedInbound,
  contentPreview,
  inboundPreview,
  type MessageChange,
} from '#attendant/echo'
import { correctionNote } from '#attendant/history'
import { InboundStatus } from '#models/whatsapp_inbound_message'
import type WhatsAppConversationRepository from '#repositories/whatsapp_conversation_repository'

/**
 * Edits and deletions the store makes on its phone (coexistence's echoes)
 * of a message we don't have yet: the phone's own (late, or waiting for the
 * customer's message) or one of ours whose wamid isn't saved yet. They wait
 * in Redis for it. The customer's edits and deletions of their own messages
 * go through here too (`applyCustomerChange`).
 */

/** How long the phone's echoes, their statuses and changes wait for what they need. */
export const PHONE_WAIT_SECONDS = 24 * 60 * 60
/** The customer's: past the 7 days Meta retries a delivery, so a late one never undoes a newer. */
export const CUSTOMER_CHANGE_SECONDS = 8 * 24 * 60 * 60

export type PendingChange = {
  change: MessageChange
  /** Meta's time of the change, in Unix seconds. */
  at: number
}

const changeKey = (storeId: string, wamid: string) => `whatsapp:phone-change:${storeId}:${wamid}`

/**
 * The latest change of a message not here yet waits for it (a deletion
 * wins); run under the wamid's lock (`lockWamidInStore`).
 */
export async function keepPendingChange(
  storeId: string,
  change: PendingChange['change'],
  at: number,
  seconds = PHONE_WAIT_SECONDS
) {
  const key = changeKey(storeId, change.original)
  const raw = await redis.get(key)
  const kept = raw ? (JSON.parse(raw) as PendingChange) : null
  if (kept && (kept.change.action === 'revoke' || kept.at > at)) return
  await redis.set(key, JSON.stringify({ change, at }), 'EX', seconds)
}

export async function pendingChange(storeId: string, wamid: string) {
  const raw = await redis.get(changeKey(storeId, wamid))
  return raw ? (JSON.parse(raw) as PendingChange) : null
}

export const changeTime = (pending: PendingChange) => DateTime.fromSeconds(pending.at)

/** Once the message is saved with it (a failure keeps it for Meta's new delivery). */
export async function dropPendingChange(storeId: string, wamid: string) {
  await redis.del(changeKey(storeId, wamid))
}

/**
 * A change from the phone applied to a message of a conversation, under the
 * wamid's lock and the rows' (the message read again: never a stale copy),
 * with the inbox's preview when it still shows that message. Answers the
 * conversation changed, null when nothing changed, or `missing` when the
 * message isn't here yet.
 */
export async function applyPhoneChange(
  trx: TransactionClientContract,
  conversations: WhatsAppConversationRepository,
  storeId: string,
  pending: PendingChange
): Promise<string | null | 'missing'> {
  const { change, at } = pending
  await conversations.lockWamidInStore(trx, storeId, change.original)
  const row = await conversations.messageByWamidInStore(trx, storeId, change.original)
  if (!row) return 'missing'
  if (!row.conversationId) return null
  const content = changedContent(row.content, change, at)
  if (!content) return null
  const locked = await conversations.lockInStore(trx, storeId, row.conversationId)
  const before = contentPreview(row.content).slice(0, 300)
  const after = contentPreview(content).slice(0, 300)
  if (before && after && locked.lastFrom !== 'customer' && locked.lastText === before) {
    locked.lastText = after
    await locked.useTransaction(trx).save()
  }
  row.content = content
  await row.useTransaction(trx).save()
  return locked.id
}

const correctionsKey = (conversationId: string) => `whatsapp:corrections:${conversationId}`

const settledKey = (conversationId: string) => `whatsapp:settled:${conversationId}`

/** The cart was ordered or cancelled by this message: changes up to it say nothing new. */
export async function settleUpTo(conversationId: string, inboundId: number) {
  await redis.set(settledKey(conversationId), String(inboundId), 'EX', CUSTOMER_CHANGE_SECONDS)
}

/**
 * The AI is told of a changed message with the customer's next words
 * (`corrections`); not of one from before the last order or cancellation
 * (`settleUpTo`), which would read as a new request.
 */
export async function noteCorrection(
  conversationId: string,
  message: { id: number; text: string | null },
  now: { text: string | null; deleted: boolean }
) {
  const note = correctionNote(message.text, now.text, now.deleted)
  if (!note) return
  const settled = await redis.get(settledKey(conversationId))
  if (settled && message.id <= Number(settled)) return
  const key = correctionsKey(conversationId)
  await redis.multi().rpush(key, note).expire(key, PHONE_WAIT_SECONDS).exec()
}

/** What changed since the AI's last answer, oldest first, after the `read` ones. */
export async function corrections(conversationId: string, read = 0) {
  return await redis.lrange(correctionsKey(conversationId), read, -1)
}

/** The first `read` are in the AI's saved history now. */
export async function dropCorrections(conversationId: string, read: number) {
  await redis.ltrim(correctionsKey(conversationId), read, -1)
}

/**
 * The change kept for a customer's message (`keepPendingChange`: the latest
 * one, a deletion wins) applied to it, under the wamid's lock: its words, or
 * the mark of a deleted one, and the inbox's preview when it is the latest
 * message there. Never a message to answer: one still waiting for its turn is
 * answered as it reads now, or not at all once deleted; of one the bot
 * answered, the AI is told (`noteCorrection`). The change stays in Redis, so
 * one delivered again or out of order ends the same. Answers the
 * conversation changed, or null (nothing to change, or the message isn't
 * here yet).
 */
export async function applyCustomerChange(
  trx: TransactionClientContract,
  conversations: WhatsAppConversationRepository,
  storeId: string,
  wamid: string
): Promise<string | null> {
  const pending = await pendingChange(storeId, wamid)
  if (!pending) return null
  const found = await conversations.inboundByWamidInStore(storeId, wamid, { client: trx })
  if (!found) return null
  // The conversation first, then the message as it is now.
  const conversation = await conversations.lockInStore(trx, storeId, found.conversationId)
  const row = await conversations.lockInboundInStore(trx, storeId, found.id)
  const before = row.text
  const changed = changedInbound(row, pending.change, changeTime(pending))
  if (changed) row.merge(changed)
  const deleted = pending.change.action === 'revoke'

  // Also when the message has the change already: Meta delivering the
  // original again may have put its first words back in the preview.
  if (
    conversation.lastFrom === 'customer' &&
    (await conversations.isLatestInboundInStore(trx, storeId, row))
  ) {
    conversation.lastText = inboundPreview(row)
  }
  const touched = changed !== null || conversation.$isDirty
  await conversation.useTransaction(trx).save()
  if (!changed) return touched ? conversation.id : null

  // Only what the bot answered: one written to a person isn't for the AI, and one
  // still waiting is read as it is now (a turn answering it checks at its end).
  if (row.status === InboundStatus.HANDLED && conversation.aiMessages.length > 0) {
    await noteCorrection(conversation.id, { id: row.id, text: before }, { text: row.text, deleted })
  }
  if (deleted && row.status === InboundStatus.PENDING) row.status = InboundStatus.IGNORED
  await row.useTransaction(trx).save()
  return conversation.id
}
