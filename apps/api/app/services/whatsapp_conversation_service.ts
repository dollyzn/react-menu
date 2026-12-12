import { createHash, randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { generateText, Output } from 'ai'
import { z } from 'zod'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import type {
  WhatsAppAttendantPeriod,
  WhatsAppAttendantStatus,
  WhatsAppConversationCart,
  WhatsAppConversationCopilot,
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
import WhatsAppMessage, {
  MessageKind,
  MessageStatus,
  type MessageContent,
} from '#models/whatsapp_message'
import { sendFailure } from '#whatsapp/errors'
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
import { menuMessage, type Reply, type StoreFacts } from '#attendant/replies'
import Transcriber from '#attendant/transcriber'
import {
  cleanCopilot,
  type CopilotCache,
  copilotKey,
  copilotPrompt,
  copilotTranscript,
} from '#attendant/copilot'
import { mediaState } from '#attendant/media_state'
import { tokensOf } from '#assistant/messages'
import AssistantUsage from '#models/assistant_usage'
import WhatsAppMediaService, {
  ATTACHMENT_TYPES,
  MAX_DOCUMENT_BYTES,
  MAX_IMAGE_BYTES,
  MEDIA_RETENTION_DAYS,
} from '#services/whatsapp_media_service'
import { WhatsAppApiError } from '#whatsapp/client'

/** What one of our replies showed: its text, buttons, link, the menu's picture or its pages. */
export function replyParts(content: MessageContent | null) {
  const empty = {
    text: '',
    buttons: [] as string[],
    link: null,
    replyTo: null as WhatsAppConversationMessage['replyTo'],
    list: null as WhatsAppConversationMessage['list'],
    menuImage: false,
    menuPage: null as number | null,
    menuCards: null as WhatsAppConversationMessage['menuCards'],
  }
  if (!content) return empty
  if (content.type === 'text') return { ...empty, text: content.body }
  if (content.type === 'media') {
    return { ...empty, text: content.caption ?? '', menuPage: content.menuPage ?? null }
  }
  if (content.type !== 'interactive') return empty
  type Link = { display_text?: string; url?: string }
  const interactive = content.interactive as {
    type?: string
    header?: { type?: string }
    body?: { text?: string }
    action?: {
      buttons?: { reply?: { title?: string } }[]
      parameters?: Link
      cards?: { action?: { parameters?: Link } }[]
      button?: string
      sections?: { rows?: { title?: string }[] }[]
    }
  }
  if (interactive.type === 'list') {
    return {
      ...empty,
      text: interactive.body?.text ?? '',
      list: {
        label: interactive.action?.button ?? 'Ver opções',
        rows: (interactive.action?.sections ?? []).flatMap((section) =>
          (section.rows ?? []).map((row) => row.title ?? '')
        ),
      },
    }
  }
  // The menu's pages in a carousel: the page of each card, its link under every one.
  if (interactive.type === 'carousel') {
    const cards = interactive.action?.cards ?? []
    const link = cards[0]?.action?.parameters
    return {
      ...empty,
      text: interactive.body?.text ?? '',
      menuCards: {
        pages: cards.length,
        label: link?.display_text ?? 'Ver cardápio',
        url: link?.url ?? '',
      },
    }
  }
  return {
    ...empty,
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

function inboundMessage(
  row: WhatsAppInboundMessage,
  kept: Set<number>,
  canHear: boolean,
  now: DateTime
): WhatsAppConversationMessage {
  let media: WhatsAppConversationMessage['media'] = null
  if (row.type === 'audio' || row.type === 'image') {
    const has = kept.has(row.id)
    media = {
      kind: row.type,
      name: null,
      path: has
        ? `stores/${row.storeId}/conversations/${row.conversationId}/media/${row.id}`
        : null,
      ...mediaState({
        kind: row.type,
        kept: has,
        problem: row.mediaProblem,
        text: row.text,
        ageMinutes: now.diff(row.createdAt, 'minutes').minutes,
        retentionDays: MEDIA_RETENTION_DAYS,
        canHear,
      }),
    }
  }
  return {
    error: null,
    id: `in-${row.id}`,
    from: 'customer',
    author: null,
    // An audio: its transcript (empty while it is heard); a photo: its caption.
    text: row.text ?? (media ? '' : 'Mensagem que o atendimento não lê'),
    audio: row.type === 'audio',
    tapped: row.type === 'button',
    buttons: [],
    link: null,
    replyTo: null,
    list: null,
    menuImage: false,
    menuPage: null,
    menuCards: null,
    media,
    status: null,
    at: row.createdAt.toISO()!,
  }
}

/**
 * A file the store sent: served from our copy while it is kept (`files`);
 * none yet is "on its way" (saved right after the send), none after the
 * retention is gone for good.
 */
function sentFile(row: WhatsAppMessage, files: Set<string>, now: DateTime) {
  const content = row.content
  if (content.type !== 'media' || content.menuPage) return null
  const has = files.has(row.id)
  const expired = !has && now.diff(row.createdAt, 'days').days >= MEDIA_RETENTION_DAYS
  return {
    kind: content.kind,
    name: content.filename,
    path: has
      ? `stores/${row.storeId}/conversations/${row.conversationId}/attachments/${row.id}`
      : null,
    problem: expired ? ('expired' as const) : null,
    transcript: null,
  }
}

function outboundMessage(
  row: WhatsAppMessage,
  files = new Set<string>(),
  now = DateTime.now()
): WhatsAppConversationMessage {
  const staff = row.kind === MessageKind.STAFF_REPLY
  const lost = row.status === MessageStatus.FAILED || row.status === MessageStatus.SKIPPED
  return {
    media: sentFile(row, files, now),
    error: lost ? sendFailure(row.errorCode, row.errorTitle) : null,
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

/** Who quotes which message (panel ids): the team's from the content, the customer's by wamid. */
type Quoted = { id: string } | { wamid: string }

function quotesOf(inbound: WhatsAppInboundMessage[], outbound: WhatsAppMessage[]) {
  const byWamid = new Map<string, string>()
  for (const row of inbound) byWamid.set(row.wamid, `in-${row.id}`)
  for (const row of outbound) if (row.wamid) byWamid.set(row.wamid, `out-${row.id}`)
  const quotes = new Map<string, Quoted>()
  for (const row of inbound) {
    if (!row.replyToWamid) continue
    const id = byWamid.get(row.replyToWamid)
    quotes.set(`in-${row.id}`, id ? { id } : { wamid: row.replyToWamid })
  }
  for (const row of outbound) {
    const content = row.content
    if ((content.type === 'text' || content.type === 'media') && content.replyTo) {
      quotes.set(`out-${row.id}`, { id: content.replyTo.id })
    }
  }
  return quotes
}

/** A quoted message of ours that isn't a conversation's (an order notice, the login), by kind. */
function noticeQuote(kind: MessageKind) {
  const text = kind.startsWith('login_') ? '🔑 Acesso pelo WhatsApp' : '🔔 Aviso do pedido'
  return { id: null, from: 'bot' as const, author: null, text }
}

/** What a quoted message shows on top of its reply: who and a piece of it. */
function quotePreview(message: WhatsAppConversationMessage, customer: string | null) {
  const text =
    message.text ||
    (message.media?.kind === 'audio'
      ? '🎤 Áudio'
      : message.media?.kind === 'image'
        ? '📷 Foto'
        : message.media?.kind === 'document'
          ? `📄 ${message.media.name ?? 'Documento'}`
          : message.menuCards || message.menuPage
            ? '📋 Cardápio'
            : 'Mensagem')
  return {
    id: message.id,
    from: message.from,
    author: message.from === 'customer' ? customer : message.author,
    text: text.slice(0, 160),
  }
}

/**
 * Each reply with the message it quotes: an order notice or the login by
 * kind, one not listed any more "Mensagem anterior".
 */
function withQuotes(
  messages: WhatsAppConversationMessage[],
  quotes: Map<string, Quoted>,
  notices: Map<string, MessageKind>,
  customer: string | null
) {
  const byId = new Map(messages.map((message) => [message.id, message]))
  return messages.map((message) => {
    const ref = quotes.get(message.id)
    if (!ref) return message
    const quoted = 'id' in ref ? byId.get(ref.id) : undefined
    const notice = 'wamid' in ref ? notices.get(ref.wamid) : undefined
    return {
      ...message,
      replyTo: quoted
        ? quotePreview(quoted, customer)
        : notice
          ? noticeQuote(notice)
          : { id: null, from: null, author: null, text: 'Mensagem anterior' },
    }
  })
}

/** A reply that didn't go is sent again only this long after it was written. */
export const RETRY_HOURS = 24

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
    private orders: OrderRepository,
    private media: WhatsAppMediaService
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

  /** What "Enviar cardápio" sends now, as the thread draws it: the optimistic bubble. */
  #menuPreview(facts: StoreFacts, account: WhatsAppAccount | null) {
    const { text, link, list, menuImage, menuCards } = replyParts(
      menuMessage(facts, false, account?.menuImagePages ?? null)
    )
    return { text, link, list, menuImage, menuCards }
  }

  async detail(store: Store, id: string): Promise<WhatsAppConversationDetail> {
    const conversation = await this.conversations.findInStore(store.id, id)
    const { inbound, outbound } = await this.conversations.messagesInStore(store.id, conversation)
    const kept = await this.media.keptAmong(
      store.id,
      inbound.filter((row) => row.mediaId).map((row) => row.id)
    )
    const files = await this.media.attachmentsAmong(
      store.id,
      outbound.filter((row) => row.content.type === 'media').map((row) => row.id)
    )
    const canHear = Boolean(this.transcriber.providerFor(store))
    const now = DateTime.now()
    const quotes = quotesOf(inbound, outbound)
    const notices = await this.conversations.noticeKindsInStore(
      store.id,
      [...quotes.values()].flatMap((ref) => ('wamid' in ref ? [ref.wamid] : []))
    )
    const messages = withQuotes(
      [
        ...inbound.map((row) => inboundMessage(row, kept, canHear, now)),
        ...outbound.map((row) => outboundMessage(row, files, now)),
      ]
        .sort((a, b) => a.at.localeCompare(b.at))
        .slice(-80),
      quotes,
      notices,
      conversation.profileName
    )
    const account = await WhatsAppAccount.findBy('storeId', store.id)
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
      menuPreview: this.#menuPreview(await this.attendant.storeFacts(store), account),
      cart: await this.#cart(store, conversation),
      orders: orders.map((order) => ({
        id: order.id,
        number: order.number,
        status: order.status,
        total: order.total,
        createdAt: order.createdAt.toISO()!,
      })),
      customer: await this.#customer(store, conversation),
      copilot: this.models.choices(store).defaultModel !== null,
    }
  }

  async #customer(store: Store, conversation: WhatsAppConversation) {
    const stats = await this.orders.customerStatsInStore(store.id, () =>
      this.customers.idsByPhoneInStore(store.id, conversation.phone)
    )
    return {
      firstContactAt: conversation.createdAt.toISO()!,
      orders: stats.orders,
      spent: stats.spent,
      averageTicket: stats.orders ? Math.round((stats.spent / stats.orders) * 100) / 100 : null,
      firstOrderAt: stats.firstOrderAt,
      lastOrderAt: stats.lastOrderAt,
      favorites: stats.favorites,
    }
  }

  /** A customer's audio or photo for the team (404 when not kept, or another store's). */
  async mediaOf(storeId: string, conversationId: string, messageId: number) {
    const media = await this.media.forMessageInStore(storeId, conversationId, messageId)
    if (!media) throw new AppException('Mídia não encontrada', 404)
    return media
  }

  /** A file the store sent, for the panel (404 when not kept, or another store's). */
  async attachmentOf(storeId: string, conversationId: string, messageId: string) {
    const file = await this.media.attachmentInStore(storeId, conversationId, messageId)
    if (!file) throw new AppException('Arquivo não encontrado', 404)
    return file
  }

  /** The message a reply quotes, in this conversation; 422 when it isn't one Meta knows. */
  async #quote(store: Store, conversation: WhatsAppConversation, ref: string | null) {
    if (!ref) return {}
    const wamid = await this.conversations.quotableInStore(store.id, conversation.id, ref)
    if (!wamid) {
      throw new AppException(
        'Essa mensagem não pode ser respondida: ela não está nesta conversa ou não chegou ao WhatsApp.',
        422,
        'E_REPLY_NOT_FOUND'
      )
    }
    return { replyTo: { wamid, id: ref } }
  }

  /** One of ours as the panel shows it, its file looked up. */
  async #present(row: WhatsAppMessage) {
    const files =
      row.content.type === 'media'
        ? await this.media.attachmentsAmong(row.storeId, [row.id])
        : new Set<string>()
    return outboundMessage(row, files)
  }

  /**
   * Pipo reads the conversation for the person answering: a summary, the
   * next step and up to 3 replies to send. Kept with the last message it
   * read: asking again costs nothing until someone writes (`refresh` asks
   * anew). Counts toward the store's assistant messages of the day.
   */
  async copilot(
    store: Store,
    id: string,
    user: User,
    input: { refresh?: boolean }
  ): Promise<WhatsAppConversationCopilot> {
    const conversation = await this.conversations.findInStore(store.id, id)
    const detail = await this.detail(store, id)
    const upTo = detail.messages.at(-1)?.id ?? null
    if (!upTo) {
      throw new AppException('Ainda não há mensagens para ler.', 422, 'E_COPILOT_EMPTY')
    }
    // The same messages read the same (a transcript that came later reads anew).
    const transcript = copilotTranscript(detail.messages)
    const key = copilotKey(transcript)
    if (!input.refresh && conversation.copilot?.key === key) {
      return { ...conversation.copilot.result, cached: true }
    }
    const resolved = this.models.resolve(store)
    if (!resolved) {
      throw new AppException(
        'O Pipo ainda não foi configurado nesta loja. Um gerente pode ligá-lo na aba Assistente.',
        503,
        'E_ASSISTANT_DISABLED'
      )
    }
    const { default: AssistantService } = await import('#services/assistant_service')
    const assistant = await app.container.make(AssistantService)
    const usage = await assistant.usage(store.id)
    if (usage.used >= usage.limit) {
      throw new AppException(
        `A loja usou as ${usage.limit} mensagens de hoje do assistente. Amanhã libera de novo.`,
        429,
        'E_ASSISTANT_LIMIT'
      )
    }

    const facts = await this.attendant.storeFacts(store)
    const system = copilotPrompt({
      storeName: store.name,
      storeStatus: facts.isOpen
        ? `aberta${facts.closesAt ? ` até ${facts.closesAt}` : ''}`
        : `fechada${facts.opensAt ? `, abre ${facts.opensAt}` : ''}`,
      customerName: conversation.profileName,
      handledBy:
        detail.state === 'human'
          ? 'a equipe (o automático está pausado)'
          : 'o atendimento automático',
      cart: detail.cart?.lines.length
        ? `${detail.cart.lines.map((line) => `${line.quantity}x ${line.name}`).join(', ')} (total R$ ${detail.cart.total.toFixed(2)})`
        : null,
      orders: detail.orders.map(
        (order) =>
          `#${order.number} ${order.status} R$ ${order.total.toFixed(2)} em ${DateTime.fromISO(order.createdAt).setZone(BUSINESS_TIMEZONE).toFormat('dd/MM HH:mm')}`
      ),
    })
    let result
    try {
      result = await generateText({
        model: resolved.model,
        system,
        prompt: transcript,
        output: Output.object({
          // No length limits in the schema (not every provider takes them): trimmed after.
          schema: z.object({
            resumo: z.string(),
            proximoPasso: z.string(),
            respostas: z.array(z.string()),
          }),
        }),
        reasoning: 'low',
        maxOutputTokens: 4000,
        abortSignal: AbortSignal.timeout(45_000),
      })
    } catch (error) {
      logger.warn(
        {
          err: { name: (error as Error)?.name, message: (error as Error)?.message },
          storeId: store.id,
        },
        'WhatsApp copilot: model call failed'
      )
      // 424, not 5xx: the panel's automatic retries would pay the model again.
      throw new AppException(
        'O Pipo não conseguiu ler a conversa agora. Tente de novo em instantes.',
        424,
        'E_COPILOT_FAILED'
      )
    }
    const total = tokensOf(result.totalUsage)
    await AssistantUsage.create({
      storeId: store.id,
      userId: user.id,
      conversationId: null,
      model: resolved.choice.id,
      question: true,
      inputTokens: total.input,
      outputTokens: total.output,
      reasoningTokens: total.reasoning,
      cacheReadTokens: total.cachedInput,
      cacheWriteTokens: result.totalUsage.inputTokenDetails?.cacheWriteTokens ?? 0,
    })
    const read = cleanCopilot(result.output)
    if (!read.summary && read.replies.length === 0) {
      throw new AppException(
        'O Pipo não conseguiu ler a conversa agora. Tente de novo em instantes.',
        424,
        'E_COPILOT_FAILED'
      )
    }
    const out = {
      ...read,
      model: resolved.choice.name,
      generatedAt: DateTime.now().toISO()!,
      upTo,
    }
    // Only this column: the turn may be saving the conversation meanwhile.
    await WhatsAppConversation.query()
      .where('id', conversation.id)
      .update({ copilot: JSON.stringify({ upTo, key, result: out } satisfies CopilotCache) })
    return { ...out, cached: false }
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
    input: { text?: string; menu?: boolean; replyTo?: string },
    key: string | null
  ): Promise<WhatsAppConversationMessage> {
    if (input.menu && input.replyTo) {
      throw new AppException(
        'O cardápio vai sem responder a uma mensagem.',
        422,
        'E_REPLY_NOT_FOUND'
      )
    }
    const dedupKey = staffKey(id, key)
    const repeated = await this.conversations.replyByKey(store.id, dedupKey)
    if (repeated) {
      await this.messages.resumeStuck(repeated)
      return await this.#present(repeated)
    }

    const { conversation, account } = await this.#answerable(store, id)
    // The menu: its pages in a carousel with the link (one message).
    const content: Reply = input.menu
      ? menuMessage(
          await this.attendant.storeFacts(store),
          false,
          await this.attendant.menuPagesFor(store, account, conversation)
        )
      : {
          type: 'text',
          body: input.text!.trim(),
          ...(await this.#quote(store, conversation, input.replyTo ?? null)),
        }

    this.#takeOver(conversation, user)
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
    return await this.#present(sent!)
  }

  /**
   * A person sends a photo or a document (with a caption) inside the
   * window: uploaded to the number's media, sent, and our copy kept for the
   * panel. The type comes from the extension (`ATTACHMENT_TYPES`). The same
   * Idempotency-Key again answers the one already sent, uploading nothing.
   */
  async attach(
    store: Store,
    id: string,
    user: User,
    file: { bytes: Buffer; extname: string; filename: string },
    caption: string | null,
    key: string | null,
    replyTo: string | null = null
  ): Promise<WhatsAppConversationMessage> {
    const type = ATTACHMENT_TYPES[file.extname.toLowerCase()]
    if (!type)
      throw new AppException('Esse tipo de arquivo não pode ser enviado.', 422, 'E_FILE_TYPE')
    const max = type.kind === 'image' ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES
    if (file.bytes.length > max) {
      throw new AppException(
        `O arquivo passa de ${max / 1_000_000} MB, o limite para ${type.kind === 'image' ? 'fotos' : 'documentos'}.`,
        422,
        'E_FILE_TOO_LARGE'
      )
    }
    const dedupKey = staffKey(id, key)
    const repeated = await this.conversations.replyByKey(store.id, dedupKey)
    if (repeated) {
      await this.messages.resumeStuck(repeated)
      return await this.#present(repeated)
    }

    const { conversation, account } = await this.#answerable(store, id)
    const quote = await this.#quote(store, conversation, replyTo)
    const filename =
      file.filename.replace(/[\\/\r\n]/g, '_').slice(-200) || `arquivo.${file.extname}`
    let mediaId: string
    try {
      mediaId = await this.media.upload(account, {
        bytes: file.bytes,
        mimeType: type.mimeType,
        filename,
      })
    } catch (error) {
      if (!(error instanceof WhatsAppApiError)) throw error
      throw new AppException(
        error.transient
          ? 'O WhatsApp não respondeu agora. Tente de novo em instantes.'
          : sendFailure(error.code, null),
        error.transient ? 503 : 422,
        'E_WHATSAPP_SEND'
      )
    }

    this.#takeOver(conversation, user)
    conversation.lastText = (
      caption || (type.kind === 'image' ? '📷 Foto' : `📄 ${filename}`)
    ).slice(0, 300)
    conversation.lastFrom = 'staff'
    conversation.lastMessageAt = DateTime.now()
    await conversation.save()
    const sent = await this.messages.sendNow({
      storeId: store.id,
      conversationId: conversation.id,
      sentById: user.id,
      kind: MessageKind.STAFF_REPLY,
      dedupKey,
      to: conversation.waId,
      content: {
        type: 'media',
        kind: type.kind,
        mediaId,
        mimeType: type.mimeType,
        filename,
        caption,
        ...quote,
      },
    })
    if (sent) {
      await this.media.keepAttachment({
        storeId: store.id,
        messageId: sent.id,
        mimeType: type.mimeType,
        filename,
        bytes: file.bytes,
      })
    }
    changed(conversation)
    const row = await this.conversations.replyByKey(store.id, dedupKey)
    return await this.#present(row!)
  }

  /** The conversation, when the store may write in it now (connected, inside the window). */
  async #answerable(store: Store, id: string) {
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
    return { conversation, account }
  }

  /** A person answers: the bot steps aside for a while, and it was seen. */
  #takeOver(conversation: WhatsAppConversation, user: User) {
    const now = DateTime.now()
    if (!conversation.humanNow()) {
      conversation.state = ConversationState.HUMAN
      conversation.handoffReason = `${user.name ?? 'Alguém da equipe'} respondeu pelo painel.`
    }
    conversation.humanUntil = now.plus({ hours: HUMAN_HOURS })
    conversation.seenAt = now
  }

  /**
   * A reply that didn't go (the bot's or a person's), sent again from the
   * panel with the same content. One that went meanwhile (or a repeated
   * request) answers as it is; the window and the connection are checked
   * like a new reply.
   */
  async retryReply(store: Store, id: string, messageId: string) {
    const conversation = await this.conversations.findInStore(store.id, id)
    const row = await this.conversations.replyInConversationInStore(store.id, id, messageId)
    if (!row) throw new AppException('Mensagem não encontrada.', 404, 'E_NOT_FOUND')
    if (row.status === MessageStatus.FAILED || row.status === MessageStatus.SKIPPED) {
      // An old one would arrive out of context (a cart's buttons, a menu Meta no longer keeps).
      if (row.createdAt < DateTime.now().minus({ hours: RETRY_HOURS })) {
        throw new AppException(
          'Essa mensagem é de mais de 24 horas: escreva uma nova em vez de reenviar.',
          409,
          'E_RETRY_TOO_OLD'
        )
      }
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
      if (await this.messages.retry(row.id)) changed(conversation)
    }
    const now = await this.conversations.replyInConversationInStore(store.id, id, messageId)
    return await this.#present(now!)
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

/** A person's reply, once per Idempotency-Key (within the column's 120 characters). */
function staffKey(conversationId: string, key: string | null) {
  const tag = createHash('sha256')
    .update(key ?? randomUUID())
    .digest('hex')
    .slice(0, 40)
  return `staff:${conversationId}:${tag}`
}

/** After the commit: the conversation's screens read it again (a hint). */
function changed(conversation: WhatsAppConversation) {
  broadcastStoreEvent({
    type: 'conversation.changed',
    storeId: conversation.storeId,
    conversationId: conversation.id,
  })
}
