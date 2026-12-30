import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { DateTime } from 'luxon'
import { containing } from '#helpers/like'
import WhatsAppConversation, { ConversationState } from '#models/whatsapp_conversation'
import WhatsAppInboundMessage, {
  InboundStatus,
  type InboundType,
} from '#models/whatsapp_inbound_message'
import WhatsAppMessage, {
  CONVERSATION_KINDS,
  MessageKind,
  MessageStatus,
  type MessageContent,
} from '#models/whatsapp_message'

/** Whether an update or delete touched a row (pg answers a count, or the rows). */
const touched = (result: unknown) =>
  Number(Array.isArray(result) ? result.length : (result ?? 0)) > 0

export type ConversationFilter = 'all' | 'human' | 'unread' | 'archived'

/** Waiting for a person: a person has it and nobody of the team answered the customer yet. */
const WAITING = "state = 'human' and human_until > now() and waiting_since is not null"
/** A reply of the team (the panel's or the store's phone's) that didn't fail, in conversation `c`. */
const TEAM_ANSWER = `select 1 from whatsapp_messages m
  where m.conversation_id = c.id and m.kind in ('staff_reply', 'phone_reply')
    and m.status not in ('failed', 'skipped')`
const UNREAD = 'seen_at is null or coalesce(last_received_at, last_inbound_at) > seen_at'

/** The inbox's first page; the panel asks for more as the list grows ("Carregar mais"). */
export const CONVERSATIONS_PER_PAGE = 30
/** The most one page holds (the panel grows its page instead of paging). */
export const CONVERSATIONS_MAX_PER_PAGE = 300

/** The store's WhatsApp conversations (ADR 0030), always through the store. */
export default class WhatsAppConversationRepository {
  /**
   * The latest message first, paginated. Archived ones only under `archived`
   * or in a search;
   * `human`: the customer waits for a person; `unread`: new since opened.
   */
  async listInStore(
    storeId: string,
    options: { filter?: ConversationFilter; search?: string; page?: number; perPage?: number } = {}
  ) {
    const search = options.search?.trim()
    const digits = search?.replace(/\D/g, '') ?? ''
    return await WhatsAppConversation.query()
      .where('storeId', storeId)
      .if(
        options.filter === 'archived',
        (query) => query.whereNotNull('archivedAt'),
        // A search finds archived ones too (marked as such in the list).
        (query) => query.if(!search, (inner) => inner.whereNull('archivedAt'))
      )
      .if(options.filter === 'human', (query) => query.whereRaw(`(${WAITING})`))
      .if(options.filter === 'unread', (query) => query.whereRaw(`(${UNREAD})`))
      .if(search, (query) =>
        query.where((inner) => {
          inner.whereILike('profileName', containing(search!))
          if (digits.length >= 3) inner.orWhereILike('phone', containing(digits))
        })
      )
      // The id breaks ties, so a page never repeats or skips one.
      .orderByRaw('coalesce(last_message_at, last_inbound_at) desc, id')
      .paginate(options.page ?? 1, options.perPage ?? CONVERSATIONS_PER_PAGE)
  }

  /**
   * The inbox's counters, outside the archive: waiting for a person; the
   * customer wrote since opened. And how many are archived.
   */
  async countsInStore(storeId: string) {
    const [row] = await db
      .from('whatsapp_conversations')
      .where('store_id', storeId)
      .select(
        db.raw(`count(*) filter (where archived_at is null and (${WAITING}))::int as waiting`),
        db.raw(`count(*) filter (where archived_at is null and (${UNREAD}))::int as unread`),
        db.raw('count(*) filter (where archived_at is not null)::int as archived')
      )
    return {
      waiting: Number(row?.waiting ?? 0),
      unread: Number(row?.unread ?? 0),
      archived: Number(row?.archived ?? 0),
    }
  }

  /** Another store's conversation is a 404. */
  async findInStore(storeId: string, id: string) {
    return await WhatsAppConversation.query().where({ id, storeId }).firstOrFail()
  }

  /** The store and phone's conversation, created on its first message (a repeat changes nothing). */
  async ensureInStore(
    storeId: string,
    input: { phone: string; waId: string; profileName: string | null; at: DateTime }
  ) {
    await db
      .knexQuery()
      .table('whatsapp_conversations')
      .insert({
        store_id: storeId,
        phone: input.phone,
        wa_id: input.waId,
        profile_name: input.profileName,
        state: ConversationState.BOT,
        last_inbound_at: input.at.toJSDate(),
        created_at: new Date(),
        updated_at: new Date(),
      })
      .onConflict(['store_id', 'phone'])
      .ignore()
  }

  /** A new message of the customer arrived now: unread from here on, and out of the archive. */
  async receivedInStore(storeId: string, id: string) {
    await WhatsAppConversation.query()
      .where({ id, storeId })
      .update({ lastReceivedAt: new Date(), archivedAt: null })
  }

  /**
   * A new message of the customer while a person has the conversation: they
   * wait from it, unless already waiting, or a reply of the team (the panel's
   * or the phone's, not failed) is from after it (it arrived late, or Meta
   * delivered it again after the answer). Meta's times are whole seconds: an
   * answer in the same second doesn't count.
   */
  async waitingFromInStore(storeId: string, id: string, at: DateTime) {
    await db.rawQuery(
      `update whatsapp_conversations c set waiting_since = :at
        where c.id = :id and c.store_id = :storeId and c.waiting_since is null
          and c.state = 'human' and c.human_until > now()
          and not exists (${TEAM_ANSWER} and coalesce(m.sent_at, m.created_at) > cast(:at as timestamptz) + interval '1 second')`,
      { at: at.toJSDate(), id, storeId }
    )
  }

  /**
   * A reply of the team that went out after all failed (the job gave up, or
   * Meta said "failed"): the customer waits again, from their first message
   * after the team's last answer that did go, unless one went after it.
   */
  async waitingAgainInStore(storeId: string, id: string, failedAt: DateTime) {
    await db.rawQuery(
      `update whatsapp_conversations c set waiting_since = coalesce(
          (select min(i.sent_at) from whatsapp_inbound_messages i
            where i.conversation_id = c.id
              and i.sent_at > coalesce(
                (select max(coalesce(m.sent_at, m.created_at)) from whatsapp_messages m
                  where m.conversation_id = c.id and m.kind in ('staff_reply', 'phone_reply')
                    and m.status not in ('failed', 'skipped') and m.created_at < :failedAt),
                cast(:failedAt as timestamptz) - interval '24 hours')),
          c.last_inbound_at)
        where c.id = :id and c.store_id = :storeId and c.waiting_since is null
          and c.state = 'human' and c.human_until > now()
          and not exists (${TEAM_ANSWER} and m.created_at > :failedAt)`,
      { failedAt: failedAt.toJSDate(), id, storeId }
    )
  }

  /**
   * The team's reply went: the customer isn't waiting any more, unless they
   * wrote after `upTo` (the last message the reply could have read).
   */
  async answeredInStore(storeId: string, id: string, upTo: DateTime) {
    await WhatsAppConversation.query()
      .where({ id, storeId })
      .where('lastInboundAt', '<=', upTo.toJSDate())
      .update({ waitingSince: null })
  }

  /**
   * Into the archive, unless the customer wrote after what the team saw (the
   * last message the panel showed, `inbound`; else what we had, `received`):
   * a message arriving meanwhile keeps it in the inbox.
   */
  async archiveInStore(
    storeId: string,
    id: string,
    upTo: { received?: DateTime; inbound?: DateTime }
  ) {
    await WhatsAppConversation.query()
      .where({ id, storeId })
      .whereNull('archivedAt')
      .if(upTo.inbound, (query) => query.where('lastInboundAt', '<=', upTo.inbound!.toJSDate()))
      .if(upTo.received, (query) =>
        query.whereRaw('coalesce(last_received_at, last_inbound_at) <= ?', [
          upTo.received!.toJSDate(),
        ])
      )
      .update({ archivedAt: new Date() })
  }

  /** The store and phone's conversation, if the customer ever wrote. */
  async findByPhoneInStore(storeId: string, phone: string) {
    return await WhatsAppConversation.query().where({ storeId, phone }).first()
  }

  /**
   * A message the store sent from its phone (coexistence's echo), once per
   * wamid: false when it was there already (Meta delivering it again) or
   * the wamid is one of ours.
   */
  async insertEchoInStore(
    trx: TransactionClientContract,
    storeId: string,
    input: {
      conversationId: string
      wamid: string
      to: string
      content: MessageContent
      at: DateTime
      createdAt: DateTime
    }
  ) {
    const ours = await WhatsAppMessage.query({ client: trx })
      .where({ storeId, wamid: input.wamid })
      .first()
    if (ours) return false
    const [row] = await trx
      .knexQuery()
      .table('whatsapp_messages')
      .insert({
        store_id: storeId,
        conversation_id: input.conversationId,
        kind: MessageKind.PHONE_REPLY,
        dedup_key: `echo:${input.wamid}`,
        to: input.to,
        content: JSON.stringify(input.content),
        wamid: input.wamid,
        status: MessageStatus.SENT,
        sent_at: input.at.toJSDate(),
        // The thread's order: by arrival, like the customer's (Meta's time is in whole seconds).
        created_at: input.createdAt.toJSDate(),
        updated_at: new Date(),
      })
      .onConflict('dedup_key')
      .ignore()
      .returning('id')
    return Boolean(row)
  }

  /** A message of a conversation (any of ours), by its wamid, locked: the phone edits or deletes it. */
  async messageByWamidInStore(trx: TransactionClientContract, storeId: string, wamid: string) {
    return await WhatsAppMessage.query({ client: trx })
      .where({ storeId, wamid })
      .whereIn('kind', CONVERSATION_KINDS)
      .forUpdate()
      .first()
  }

  /** The store's phone messages in this conversation written after `since` (Meta's time). */
  async phoneRepliesSinceInStore(
    trx: TransactionClientContract,
    storeId: string,
    conversationId: string,
    since: DateTime
  ) {
    return await WhatsAppMessage.query({ client: trx })
      .where({ storeId, conversationId, kind: MessageKind.PHONE_REPLY })
      .where('sentAt', '>', since.toJSDate())
      .orderBy('sentAt', 'asc')
  }

  /** When the customer wrote their last message up to `at` (Meta's time), or null. */
  async customerWroteByInStore(
    trx: TransactionClientContract,
    storeId: string,
    conversationId: string,
    at: DateTime
  ) {
    const row = await WhatsAppInboundMessage.query({ client: trx })
      .where({ storeId, conversationId })
      .where('sentAt', '<=', at.toJSDate())
      .orderBy('sentAt', 'desc')
      .first()
    return row?.sentAt ?? null
  }

  /**
   * One wamid at a time for the transaction: a message of the phone and its
   * edit or deletion, handled at once, never miss each other.
   */
  async lockWamidInStore(trx: TransactionClientContract, storeId: string, wamid: string) {
    await trx.rawQuery('select pg_advisory_xact_lock(hashtext(?))', [`echo:${storeId}:${wamid}`])
  }

  /** The store's conversation, locked for the transaction. */
  async lockInStore(trx: TransactionClientContract, storeId: string, id: string) {
    return await WhatsAppConversation.query({ client: trx })
      .where({ storeId, id })
      .forUpdate()
      .firstOrFail()
  }

  /** The store and phone's conversation, locked for the transaction. */
  async lockByPhoneInStore(trx: TransactionClientContract, storeId: string, phone: string) {
    return await WhatsAppConversation.query({ client: trx })
      .where({ storeId, phone })
      .forUpdate()
      .firstOrFail()
  }

  /** Only the inbox's preview of a heard audio, unless something newer came since. */
  async previewHeardInStore(storeId: string, id: string, text: string) {
    await WhatsAppConversation.query()
      .where({ id, storeId })
      .where('lastFrom', 'customer')
      .where('lastText', '🎤 Áudio')
      .update({ lastText: text })
  }

  /** Only Pipo's last reading (the turn may be saving the conversation meanwhile). */
  async saveCopilotInStore(storeId: string, id: string, copilot: unknown) {
    await WhatsAppConversation.query()
      .where({ id, storeId })
      .update({ copilot: JSON.stringify(copilot) })
  }

  // ─── The turn's lease (`busy_until`): one turn per conversation ────────

  /** Takes it when free (or left by a turn that died); false when a turn has it. */
  async claimInStore(storeId: string, id: string, until: Date) {
    const updated = await db
      .from('whatsapp_conversations')
      .where({ id, store_id: storeId })
      .where((query) => query.whereNull('busy_until').orWhere('busy_until', '<', new Date()))
      .update({ busy_until: until })
    return touched(updated)
  }

  /** Holds it longer; false when another turn took it meanwhile. */
  async extendInStore(storeId: string, id: string, held: Date, until: Date) {
    const updated = await db
      .from('whatsapp_conversations')
      .where({ id, store_id: storeId, busy_until: held })
      .update({ busy_until: until })
    return touched(updated)
  }

  async releaseInStore(storeId: string, id: string, held: Date) {
    await db
      .from('whatsapp_conversations')
      .where({ id, store_id: storeId, busy_until: held })
      .update({ busy_until: null })
  }

  // ─── The customer's messages ────────────────────────────────────────────

  /** Saved once per wamid: its id, or null when Meta delivered it before. */
  async insertInboundInStore(
    storeId: string,
    input: {
      conversationId: string
      wamid: string
      type: InboundType
      text: string | null
      buttonId: string | null
      mediaId: string | null
      replyToWamid: string | null
      status: InboundStatus
      sentAt: DateTime
    }
  ): Promise<number | null> {
    const [row] = await db
      .knexQuery()
      .table('whatsapp_inbound_messages')
      .insert({
        store_id: storeId,
        conversation_id: input.conversationId,
        wamid: input.wamid,
        type: input.type,
        text: input.text,
        button_id: input.buttonId,
        media_id: input.mediaId,
        reply_to_wamid: input.replyToWamid,
        status: input.status,
        sent_at: input.sentAt.toJSDate(),
        created_at: new Date(),
      })
      .onConflict('wamid')
      .ignore()
      .returning('id')
    return row ? Number(row.id ?? row) : null
  }

  /** One of the store's received messages by its wamid (`pending`: only one still waiting). */
  async inboundByWamidInStore(
    storeId: string,
    wamid: string,
    options: { pending?: boolean; client?: TransactionClientContract } = {}
  ) {
    return await WhatsAppInboundMessage.query({ client: options.client })
      .where({ storeId, wamid })
      .if(options.pending, (query) => query.where('status', InboundStatus.PENDING))
      .first()
  }

  async inboundInStore(storeId: string, id: number) {
    return await WhatsAppInboundMessage.query().where({ storeId, id }).first()
  }

  /** A customer's message, locked for the transaction (they edited or deleted it). */
  async lockInboundInStore(trx: TransactionClientContract, storeId: string, id: number) {
    return await WhatsAppInboundMessage.query({ client: trx })
      .where({ storeId, id })
      .forUpdate()
      .firstOrFail()
  }

  /** Whether the customer sent nothing in the conversation after this message. */
  async isLatestInboundInStore(
    trx: TransactionClientContract,
    storeId: string,
    message: { id: number; conversationId: string }
  ) {
    const later = await WhatsAppInboundMessage.query({ client: trx })
      .where({ storeId, conversationId: message.conversationId })
      .where('id', '>', message.id)
      .select('id')
      .first()
    return !later
  }

  /** These messages as they are now (edited or deleted since they were read?). */
  async inboundNowInStore(trx: TransactionClientContract, storeId: string, ids: number[]) {
    return await WhatsAppInboundMessage.query({ client: trx })
      .where({ storeId })
      .whereIn('id', ids)
      .select('id', 'type', 'text')
  }

  /** An audio's transcript; false when the customer deleted it meanwhile (nothing is saved). */
  async saveTranscriptInStore(storeId: string, id: number, text: string) {
    const [updated] = await WhatsAppInboundMessage.query()
      .where({ storeId, id, type: 'audio' })
      .update({ text })
    return Number(updated) > 0
  }

  /** What the conversation has waiting for the bot, oldest first. */
  async pendingInStore(storeId: string, conversationId: string) {
    return await WhatsAppInboundMessage.query()
      .where({ storeId, conversationId, status: InboundStatus.PENDING })
      .orderBy('id')
  }

  async markInboundInStore(
    storeId: string,
    ids: number[],
    status: InboundStatus,
    client?: TransactionClientContract
  ) {
    await WhatsAppInboundMessage.query({ client })
      .where('storeId', storeId)
      .whereIn('id', ids)
      .update({ status })
  }

  /** A media that couldn't be kept, unless it already says why. */
  async mediaFailedInStore(storeId: string, id: number) {
    await WhatsAppInboundMessage.query()
      .where({ storeId, id })
      .whereNull('mediaProblem')
      .update({ mediaProblem: 'failed' })
  }

  // ─── Ours, in the conversation ──────────────────────────────────────────

  /** Whether anything of ours went to the conversation since then. */
  async repliedSinceInStore(storeId: string, conversationId: string, since: DateTime) {
    const row = await WhatsAppMessage.query()
      .where({ storeId, conversationId })
      // The bot's and the panel's: the phone's may be the app's own greeting.
      .whereIn('kind', [MessageKind.CHAT_REPLY, MessageKind.STAFF_REPLY])
      .where('createdAt', '>', since.toJSDate())
      .select('id')
      .first()
    return row !== null
  }

  /** The latest menu (the message marked `menu`) sent since then, or null. */
  async lastMenuSinceInStore(storeId: string, conversationId: string, since: DateTime) {
    return await WhatsAppMessage.query()
      .where({ storeId, conversationId })
      .where('createdAt', '>=', since.toJSDate())
      .whereRaw("content->>'menu' = 'true'")
      .orderBy('createdAt', 'desc')
      .first()
  }

  /**
   * Whether the menu with its pages went since then (not failed ones): the
   * message marked `menu`, or the pages sent as photos before the carousel.
   */
  async menuSentSinceInStore(storeId: string, conversationId: string, since: DateTime) {
    const row = await WhatsAppMessage.query()
      .where({ storeId, conversationId })
      .where('createdAt', '>=', since.toJSDate())
      .whereNotIn('status', [MessageStatus.FAILED, MessageStatus.SKIPPED])
      .where((query) =>
        query.whereRaw("content->>'menu' = 'true'").orWhereRaw("content->>'menuPage' is not null")
      )
      .select('id')
      .first()
    return row !== null
  }

  /** The customer's messages (those the bot ignored too: a person reads them all) and the replies. */
  async messagesInStore(storeId: string, conversation: WhatsAppConversation, limit = 80) {
    const inbound = await WhatsAppInboundMessage.query()
      .where({ storeId, conversationId: conversation.id })
      .orderBy('id', 'desc')
      .limit(limit)
    const outbound = await WhatsAppMessage.query()
      .where({ storeId, conversationId: conversation.id })
      .whereIn('kind', CONVERSATION_KINDS)
      .preload('sentBy', (user) => user.select('id', 'name'))
      .orderBy('createdAt', 'desc')
      .limit(limit)
    return { inbound, outbound }
  }

  /** One of the conversation's replies (the bot's or a person's), by the store. */
  async replyInConversationInStore(storeId: string, conversationId: string, messageId: string) {
    return await WhatsAppMessage.query()
      .where({ storeId, conversationId, id: messageId })
      .whereIn('kind', CONVERSATION_KINDS)
      .preload('sentBy', (user) => user.select('id', 'name'))
      .first()
  }

  /**
   * The wamid of a message of this conversation the team may quote, by its
   * panel id (`in-<n>` the customer's, `out-<id>` ours, once Meta took it);
   * null when it isn't one.
   */
  async quotableInStore(storeId: string, conversationId: string, ref: string) {
    const inbound = /^in-(\d{1,18})$/.exec(ref)
    if (inbound) {
      const row = await WhatsAppInboundMessage.query()
        .where({ storeId, conversationId, id: Number(inbound[1]) })
        .first()
      return row?.wamid ?? null
    }
    const outbound = /^out-([0-9a-f-]{36})$/.exec(ref)
    if (!outbound) return null
    const row = await WhatsAppMessage.query()
      .where({ storeId, conversationId, id: outbound[1] })
      .whereIn('kind', CONVERSATION_KINDS)
      .whereNotNull('wamid')
      .first()
    return row?.wamid ?? null
  }

  /** The kinds of the store's other messages (order notices, the login) among these wamids. */
  async noticeKindsInStore(storeId: string, wamids: string[]) {
    if (wamids.length === 0) return new Map<string, MessageKind>()
    const rows = await WhatsAppMessage.query()
      .where({ storeId })
      .whereIn('wamid', wamids)
      .whereNotIn('kind', CONVERSATION_KINDS)
      .select('wamid', 'kind')
    return new Map(rows.map((row) => [row.wamid!, row.kind]))
  }

  /** A reply already sent with this key (the same request again). */
  async replyByKey(storeId: string, dedupKey: string) {
    return await WhatsAppMessage.query()
      .where({ storeId, dedupKey })
      .preload('sentBy', (user) => user.select('id', 'name'))
      .first()
  }
}
