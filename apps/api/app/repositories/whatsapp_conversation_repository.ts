import WhatsAppConversation from '#models/whatsapp_conversation'
import WhatsAppInboundMessage from '#models/whatsapp_inbound_message'
import WhatsAppMessage, { MessageKind } from '#models/whatsapp_message'

/** The store's WhatsApp conversations (ADR 0030), always through the store. */
export default class WhatsAppConversationRepository {
  /** The latest first; `humanOnly`: those a person has now. */
  async listInStore(storeId: string, options: { humanOnly?: boolean; limit?: number } = {}) {
    return await WhatsAppConversation.query()
      .where('storeId', storeId)
      .if(options.humanOnly, (query) =>
        query.where('state', 'human').where('humanUntil', '>', new Date())
      )
      .orderBy('lastInboundAt', 'desc')
      .limit(options.limit ?? 50)
  }

  /** Conversations a person has now. */
  async countHumanInStore(storeId: string) {
    const row = await WhatsAppConversation.query()
      .where({ storeId, state: 'human' })
      .where('humanUntil', '>', new Date())
      .count('* as total')
      .first()
    return Number(row?.$extras.total ?? 0)
  }

  /** Another store's conversation is a 404. */
  async findInStore(storeId: string, id: string) {
    return await WhatsAppConversation.query().where({ id, storeId }).firstOrFail()
  }

  /** The customer's messages (those the bot ignored too: a person reads them all) and the bot's replies. */
  async messagesInStore(storeId: string, conversation: WhatsAppConversation, limit = 50) {
    const inbound = await WhatsAppInboundMessage.query()
      .where({ storeId, conversationId: conversation.id })
      .orderBy('id', 'desc')
      .limit(limit)
    const outbound = await WhatsAppMessage.query()
      .where({ storeId, to: conversation.waId, kind: MessageKind.CHAT_REPLY })
      .orderBy('createdAt', 'desc')
      .limit(limit)
    return { inbound, outbound }
  }
}
