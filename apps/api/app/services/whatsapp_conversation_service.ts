import { createHash, randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type {
  WhatsAppAttendantPeriod,
  WhatsAppAttendantStatus,
  WhatsAppConversationCart,
  WhatsAppConversationDetail,
  WhatsAppConversationMessage,
  WhatsAppConversationSummary,
} from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { formatPhone, maskPhone } from '#helpers/phone'
import { broadcastStoreEvent } from '#helpers/realtime'
import type Store from '#models/store'
import type User from '#models/user'
import WhatsAppAccount from '#models/whatsapp_account'
import WhatsAppConversation, { ConversationState } from '#models/whatsapp_conversation'
import type WhatsAppInboundMessage from '#models/whatsapp_inbound_message'
import WhatsAppMessage, { MessageKind, type MessageContent } from '#models/whatsapp_message'
import CustomerRepository from '#repositories/customer_repository'
import OrderRepository from '#repositories/order_repository'
import WhatsAppConversationRepository, {
  type ConversationFilter,
} from '#repositories/whatsapp_conversation_repository'
import WhatsAppAttendantService, { HUMAN_HOURS } from '#services/whatsapp_attendant_service'
import WhatsAppMessageService from '#services/whatsapp_message_service'
import env from '#start/env'
import AssistantModels from '#assistant/models'
import { usageCost } from '#assistant/pricing'
import { CartError, unitsIn } from '#attendant/cart'
import { menuCard, type Reply } from '#attendant/replies'
import Transcriber from '#attendant/transcriber'

/** What one of our replies showed: its text, buttons, link and the menu's picture. */
export function replyParts(content: MessageContent | null) {
  const empty = { text: '', buttons: [] as string[], link: null, menuImage: false }
  if (!content) return empty
  if (content.type === 'text') return { ...empty, text: content.body }
  if (content.type !== 'interactive') return empty
  const interactive = content.interactive as {
    type?: string
    header?: { type?: string }
    body?: { text?: string }
    action?: {
      buttons?: { reply?: { title?: string } }[]
      parameters?: { display_text?: string; url?: string }
    }
  }
  return {
    text: interactive.body?.text ?? '',
    buttons: (interactive.action?.buttons ?? []).map((button) => button.reply?.title ?? ''),
    link:
      interactive.type === 'cta_url' && interactive.action?.parameters?.url
        ? {
            label: interactive.action.parameters.display_text ?? 'Abrir',
            url: interactive.action.parameters.url,
          }
        : null,
    menuImage: interactive.header?.type === 'image',
  }
}

function inboundMessage(row: WhatsAppInboundMessage): WhatsAppConversationMessage {
  return {
    id: `in-${row.id}`,
    from: 'customer',
    author: null,
    text:
      row.text ??
      (row.type === 'audio' ? 'Áudio (não transcrito)' : 'Mensagem que o atendimento não lê'),
    audio: row.type === 'audio',
    tapped: row.type === 'button',
    buttons: [],
    link: null,
    menuImage: false,
    status: null,
    at: row.createdAt.toISO()!,
  }
}

function outboundMessage(row: WhatsAppMessage): WhatsAppConversationMessage {
  const staff = row.kind === MessageKind.STAFF_REPLY
  return {
    id: `out-${row.id}`,
    from: staff ? 'staff' : 'bot',
    author: staff ? (row.sentBy?.name ?? 'Equipe') : null,
    ...replyParts(row.content),
    audio: false,
    tapped: false,
    status: row.status,
    at: row.createdAt.toISO()!,
  }
}

/**
 * The store's WhatsApp conversations for the front of house (ADR 0030):
 * the inbox, one with its messages, cart and orders, a person answering,
 * and pausing or resuming the bot. Also the attendant's numbers for the
 * managers' settings.
 */
@inject()
export default class WhatsAppConversationService {
  constructor(
    private conversations: WhatsAppConversationRepository,
    private attendant: WhatsAppAttendantService,
    private messages: WhatsAppMessageService,
    private models: AssistantModels,
    private transcriber: Transcriber,
    private customers: CustomerRepository,
    private orders: OrderRepository
  ) {}

  summary(conversation: WhatsAppConversation): WhatsAppConversationSummary {
    const human = conversation.humanNow()
    return {
      id: conversation.id,
      name: conversation.profileName,
      phone: maskPhone(conversation.phone),
      state: human ? 'human' : 'bot',
      humanUntil: human ? (conversation.humanUntil?.toISO() ?? null) : null,
      handoffReason: human ? conversation.handoffReason : null,
      lastText: conversation.lastText,
      lastFrom: conversation.lastFrom ?? 'customer',
      lastMessageAt: (conversation.lastMessageAt ?? conversation.lastInboundAt).toISO()!,
      lastInboundAt: conversation.lastInboundAt.toISO()!,
      windowEndsAt: conversation.lastInboundAt.plus({ hours: 24 }).toISO()!,
      cartUnits: unitsIn(conversation.cart ?? []),
      unread: !conversation.seenAt || conversation.lastInboundAt > conversation.seenAt,
    }
  }

  async list(storeId: string, options: { filter?: ConversationFilter; search?: string }) {
    const rows = await this.conversations.listInStore(storeId, options)
    const counts = await this.conversations.countsInStore(storeId)
    return { data: rows.map((row) => this.summary(row)), meta: counts }
  }

  async detail(store: Store, id: string): Promise<WhatsAppConversationDetail> {
    const conversation = await this.conversations.findInStore(store.id, id)
    const { inbound, outbound } = await this.conversations.messagesInStore(store.id, conversation)
    const messages = [...inbound.map(inboundMessage), ...outbound.map(outboundMessage)]
      .sort((a, b) => a.at.localeCompare(b.at))
      .slice(-80)
    const orders = await this.orders.findByCustomersInStore(
      store.id,
      this.customers.idsByPhoneInStore(store.id, conversation.phone),
      5
    )
    return {
      ...this.summary(conversation),
      fullPhone: formatPhone(conversation.phone),
      messages,
      chatLink: `https://wa.me/${conversation.waId}`,
      typing: Boolean(conversation.busyUntil && conversation.busyUntil > DateTime.now()),
      menuImageUrl: this.menuImageUrl(store),
      cart: await this.#cart(store, conversation),
      orders: orders.map((order) => ({
        id: order.id,
        number: order.number,
        status: order.status,
        total: order.total,
        createdAt: order.createdAt.toISO()!,
      })),
    }
  }

  menuImageUrl(store: Store) {
    return `${env.get('FRONTEND_URL').replace(/\/$/, '')}/${encodeURIComponent(store.slug)}/cardapio.png`
  }

  async #cart(store: Store, conversation: WhatsAppConversation) {
    if (!conversation.cart?.length) return null
    try {
      const reviewed = await this.attendant.review(store, conversation.cart)
      return {
        lines: reviewed.lines.map((line) => ({
          quantity: line.quantity,
          name: line.name,
          details: line.details,
          total: line.total,
        })),
        total: reviewed.total,
        problem: null,
      } satisfies WhatsAppConversationCart
    } catch (error) {
      if (error instanceof AppException || error instanceof CartError) {
        return { lines: [], total: 0, problem: error.message }
      }
      throw error
    }
  }

  /** Someone of the store opened it: it isn't unread any more. */
  async seen(storeId: string, id: string) {
    const conversation = await this.conversations.findInStore(storeId, id)
    conversation.seenAt = DateTime.now()
    await conversation.save()
    changed(conversation)
  }

  /**
   * A person answers from the panel (text, or the menu's card) inside the
   * customer's 24-hour window. The bot steps aside while a person talks.
   * The same Idempotency-Key again answers the reply already sent.
   */
  async reply(
    store: Store,
    id: string,
    user: User,
    input: { text?: string; menu?: boolean },
    key: string | null
  ): Promise<WhatsAppConversationMessage> {
    // Within the column's 120 characters, whatever the key's length.
    const tag = createHash('sha256')
      .update(key ?? randomUUID())
      .digest('hex')
      .slice(0, 40)
    const dedupKey = `staff:${id}:${tag}`
    const repeated = await this.conversations.replyByKey(store.id, dedupKey)
    if (repeated) {
      await this.messages.resumeStuck(repeated)
      return outboundMessage(repeated)
    }

    const conversation = await this.conversations.findInStore(store.id, id)
    const account = await WhatsAppAccount.findBy('storeId', store.id)
    if (!account?.isUsable) {
      throw new AppException(
        'O WhatsApp da loja não está conectado.',
        409,
        'E_WHATSAPP_UNAVAILABLE'
      )
    }
    if (!conversation.windowOpen()) {
      throw new AppException(
        'Passaram 24 horas da última mensagem do cliente: só ele pode reabrir a conversa.',
        409,
        'E_WINDOW_CLOSED'
      )
    }
    const content: Reply = input.menu
      ? menuCard(await this.attendant.storeFacts(store), false, {
          imageId: await this.attendant.menuImageId(store, account),
        })
      : { type: 'text', body: input.text!.trim() }

    const now = DateTime.now()
    if (!conversation.humanNow()) {
      conversation.state = ConversationState.HUMAN
      conversation.handoffReason = `${user.name ?? 'Alguém da equipe'} respondeu pelo painel.`
    }
    conversation.humanUntil = now.plus({ hours: HUMAN_HOURS })
    conversation.seenAt = now
    this.attendant.noteReply(conversation, content, 'staff')
    await conversation.save()

    await this.messages.sendNow({
      storeId: store.id,
      conversationId: conversation.id,
      sentById: user.id,
      kind: MessageKind.STAFF_REPLY,
      dedupKey,
      to: conversation.waId,
      content,
    })
    changed(conversation)
    // Sent now, or by a request with the same key that got there first.
    const sent = await this.conversations.replyByKey(store.id, dedupKey)
    return outboundMessage(sent!)
  }

  /** A person takes it: the bot keeps quiet for a while. Repeating it is harmless. */
  async pause(storeId: string, id: string) {
    const conversation = await this.conversations.findInStore(storeId, id)
    if (!conversation.humanNow()) {
      conversation.state = ConversationState.HUMAN
      conversation.handoffReason = 'Pausado pela equipe.'
    }
    conversation.humanUntil = DateTime.now().plus({ hours: HUMAN_HOURS })
    await conversation.save()
    changed(conversation)
    return this.summary(conversation)
  }

  /** The bot answers again (its next message). Repeating it is harmless. */
  async resume(storeId: string, id: string) {
    const conversation = await this.conversations.findInStore(storeId, id)
    conversation.state = ConversationState.BOT
    conversation.humanUntil = null
    conversation.handoffReason = null
    await conversation.save()
    changed(conversation)
    return this.summary(conversation)
  }

  /** The managers' view: the models, the audios and how much it was used. */
  async status(store: Store): Promise<WhatsAppAttendantStatus> {
    const { models, defaultModel } = this.models.choices(store)
    const now = DateTime.now().setZone(BUSINESS_TIMEZONE)
    // One after the other: inside a transaction they share one connection.
    const today = await this.#period(store, now.startOf('day'))
    const month = await this.#period(store, now.startOf('month'))
    return {
      aiAvailable: models.length > 0,
      models: models.map((model) => ({ id: model.id, name: model.name })),
      defaultModel,
      transcription: this.transcriber.providerFor(store),
      dailyLimit: this.attendant.dailyLimit(),
      menuImageUrl: this.menuImageUrl(store),
      today,
      month,
    }
  }

  async #period(store: Store, since: DateTime): Promise<WhatsAppAttendantPeriod> {
    const rows = await db
      .from('whatsapp_bot_usages')
      .where('store_id', store.id)
      .where('created_at', '>=', since.toJSDate())
      .groupBy('kind', 'model')
      .select('kind', 'model')
      .count('* as total')
      .sum('input_tokens as input')
      .sum('output_tokens as output')
      .sum('reasoning_tokens as reasoning')
      .sum('cache_read_tokens as cached')
      .sum('cache_write_tokens as written')
    let cost: number | null = null
    let partial = false
    let turns = 0
    let audios = 0
    for (const row of rows) {
      const count = Number(row.total)
      if (row.kind === 'transcription') {
        audios += count
        continue
      }
      turns += count
      const tokens = {
        input: Number(row.input ?? 0),
        output: Number(row.output ?? 0),
        reasoning: Number(row.reasoning ?? 0),
        cachedInput: Number(row.cached ?? 0),
      }
      const value = usageCost(
        row.model,
        tokens,
        Number(row.written ?? 0),
        store.assistantModels ?? []
      )
      if (value === null) partial ||= tokens.input + tokens.output > 0
      else cost = (cost ?? 0) + value
    }
    return { turns, audios, cost, partial }
  }
}

/** After the commit: the conversation's screens read it again (a hint). */
function changed(conversation: WhatsAppConversation) {
  broadcastStoreEvent({
    type: 'conversation.changed',
    storeId: conversation.storeId,
    conversationId: conversation.id,
  })
}
