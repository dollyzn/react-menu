import redis from '@adonisjs/redis/services/main'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { changedContent, changedInbound, contentPreview, type MessageChange } from '#attendant/echo'
import { correctHistory } from '#attendant/history'
import { previewOf } from '#attendant/inbound'
import { InboundStatus, type InboundType } from '#models/whatsapp_inbound_message'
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
  at: number
) {
  const key = changeKey(storeId, change.original)
  const raw = await redis.get(key)
  const kept = raw ? (JSON.parse(raw) as PendingChange) : null
  if (kept && (kept.change.action === 'revoke' || kept.at > at)) return
  await redis.set(key, JSON.stringify({ change, at }), 'EX', PHONE_WAIT_SECONDS)
}

export async function pendingChange(storeId: string, wamid: string) {
  const raw = await redis.get(changeKey(storeId, wamid))
  return raw ? (JSON.parse(raw) as PendingChange) : null
}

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

/**
 * The change kept for a customer's message (`keepPendingChange`: the latest
 * one, a deletion wins) applied to it, under the wamid's lock: its words,
 * the inbox's preview when it still shows them, and what the AI remembers.
 * Never a message to answer: one still waiting for its turn is answered as
 * it reads now, or not at all once deleted. It stays in Redis, so a change
 * delivered again or out of order ends the same. Answers the conversation
 * changed, or null (nothing to change, or the message isn't here yet).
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
  const later = await conversations.laterInboundInStore(trx, storeId, row)
  const changed = changedInbound(row, pending.change)

  // Also when the message has the change already: Meta delivering the
  // original again put its first words back in the preview.
  if (conversation.lastFrom === 'customer' && later.length === 0) {
    conversation.lastText = shownInInbox(changed ?? row)
  }
  // One the bot didn't answer isn't in its history (the turn answering it now corrects its own).
  if (changed && row.status === InboundStatus.HANDLED) {
    const same = later.filter(
      (other) => other.status === InboundStatus.HANDLED && other.text?.trim() === row.text?.trim()
    )
    conversation.aiMessages = correctHistory(
      conversation.aiMessages,
      row.text,
      changed.text,
      same.length
    )
  }
  const touched = changed !== null || conversation.$isDirty
  await conversation.useTransaction(trx).save()

  if (changed) {
    row.merge(changed)
    if (pending.change.action === 'revoke' && row.status === InboundStatus.PENDING) {
      row.status = InboundStatus.IGNORED
    }
    await row.useTransaction(trx).save()
  }
  return touched ? conversation.id : null
}

/** The inbox's preview of a message: a heard audio shows its words. */
function shownInInbox(row: { type: InboundType; text: string | null }) {
  return row.type === 'audio' && row.text ? `🎤 ${row.text}`.slice(0, 300) : previewOf(row)
}
