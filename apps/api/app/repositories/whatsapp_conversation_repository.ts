import db from '@adonisjs/lucid/services/db'
import { containing } from '#helpers/like'
import WhatsAppConversation from '#models/whatsapp_conversation'
import WhatsAppInboundMessage from '#models/whatsapp_inbound_message'
import WhatsAppMessage, { CONVERSATION_KINDS, type MessageKind } from '#models/whatsapp_message'

export type ConversationFilter = 'all' | 'human' | 'unread'

/** The store's WhatsApp conversations (ADR 0030), always through the store. */
export default class WhatsAppConversationRepository {
  /** The latest message first; `human`: those a person has now; `unread`: new since opened. */
  async listInStore(
    storeId: string,
    options: { filter?: ConversationFilter; search?: string; limit?: number } = {}
  ) {
    const search = options.search?.trim()
    const digits = search?.replace(/\D/g, '') ?? ''
    return await WhatsAppConversation.query()
      .where('storeId', storeId)
      .if(options.filter === 'human', (query) =>
        query.where('state', 'human').where('humanUntil', '>', new Date())
      )
      .if(options.filter === 'unread', (query) =>
        query.where((inner) =>
          inner.whereNull('seen_at').orWhereColumn('last_inbound_at', '>', 'seen_at')
        )
      )
      .if(search, (query) =>
        query.where((inner) => {
          inner.whereILike('profileName', containing(search!))
          if (digits.length >= 3) inner.orWhereILike('phone', containing(digits))
        })
      )
      .orderByRaw('coalesce(last_message_at, last_inbound_at) desc')
      .limit(options.limit ?? 60)
  }

  /** The inbox's counters: a person has it now; the customer wrote since opened. */
  async countsInStore(storeId: string) {
    const [row] = await db
      .from('whatsapp_conversations')
      .where('store_id', storeId)
      .select(
        db.raw("count(*) filter (where state = 'human' and human_until > now())::int as waiting"),
        db.raw(
          'count(*) filter (where seen_at is null or last_inbound_at > seen_at)::int as unread'
        )
      )
    return { waiting: Number(row?.waiting ?? 0), unread: Number(row?.unread ?? 0) }
  }

  /** Another store's conversation is a 404. */
  async findInStore(storeId: string, id: string) {
    return await WhatsAppConversation.query().where({ id, storeId }).firstOrFail()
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
