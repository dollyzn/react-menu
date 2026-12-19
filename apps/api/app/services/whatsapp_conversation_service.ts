import { createHash, randomUUID } from 'node:crypto'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { generateText, Output } from 'ai'
import { z } from 'zod'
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
import db from '@adonisjs/lucid/services/db'
import redis from '@adonisjs/redis/services/main'
import { formatPhone, maskPhone, phoneFromWaId } from '#helpers/phone'
import { broadcastStoreEvent } from '#helpers/realtime'
import type Store from '#models/store'
import type User from '#models/user'
import WhatsAppAccount from '#models/whatsapp_account'
import WhatsAppConversation, { ConversationState } from '#models/whatsapp_conversation'
import WhatsAppMessage, {
  MessageKind,
  MessageStatus,
  type PauseState,
  type TextContent,
} from '#models/whatsapp_message'
import { sendFailure } from '#whatsapp/errors'
import type { EchoMessage } from '#whatsapp/webhook'
import {
  applyPhoneChange,
  dropPendingChange,
  keepPendingChange,
  pendingChange,
  PHONE_WAIT_SECONDS,
} from '#whatsapp/phone_changes'
import CustomerRepository from '#repositories/customer_repository'
import OrderRepository from '#repositories/order_repository'
import WhatsAppBotUsageRepository from '#repositories/whatsapp_bot_usage_repository'
import WhatsAppConversationRepository, {
  type ConversationFilter,
} from '#repositories/whatsapp_conversation_repository'
import AssistantUsageService from '#services/assistant_usage_service'
import WhatsAppAttendantService, { HUMAN_HOURS } from '#services/whatsapp_attendant_service'
import { takeOverUntil } from '#attendant/handoff'
import WhatsAppMessageService from '#services/whatsapp_message_service'
import env from '#start/env'
import AssistantModels from '#assistant/models'
import { usageCost } from '#assistant/pricing'
import { CartError, unitsIn } from '#attendant/cart'
import {
  changedContent,
  contentPreview,
  echoAction,
  looksAutomatic,
  PHONE_HANDOFF,
  type EchoAction,
} from '#attendant/echo'
import { menuMessage, type Reply, type StoreFacts } from '#attendant/replies'
import Transcriber from '#attendant/transcriber'
import {
  cleanCopilot,
  type CopilotCache,
  copilotKey,
  copilotPrompt,
  copilotTranscript,
} from '#attendant/copilot'
import {
  inboundMessage,
  outboundMessage,
  quotesOf,
  replyParts,
  withQuotes,
} from '#attendant/present'
import { tokensOf } from '#assistant/messages'
import AssistantUsage from '#models/assistant_usage'
import WhatsAppMediaService, {
  ATTACHMENT_TYPES,
  MAX_DOCUMENT_BYTES,
  MAX_IMAGE_BYTES,
} from '#services/whatsapp_media_service'
import { WhatsAppApiError } from '#whatsapp/client'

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
    private media: WhatsAppMediaService,
    private usage: WhatsAppBotUsageRepository,
    private assistantUsage: AssistantUsageService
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
      lastAuthorId: conversation.lastFrom === 'staff' ? conversation.lastAuthorId : null,
      lastMessageAt: (conversation.lastMessageAt ?? conversation.lastInboundAt).toISO()!,
      lastInboundAt: conversation.lastInboundAt.toISO()!,
      windowEndsAt: conversation.lastInboundAt.plus({ hours: 24 }).toISO()!,
      cartUnits: unitsIn(conversation.cart ?? []),
      unread:
        !conversation.seenAt ||
        (conversation.lastReceivedAt ?? conversation.lastInboundAt) > conversation.seenAt,
      waiting: conversation.waitingNow(),
      waitingSince: conversation.waitingNow() ? conversation.waitingSince!.toISO() : null,
      archived: conversation.archivedAt !== null,
    }
  }

  async list(
    storeId: string,
    options: { filter?: ConversationFilter; search?: string; page?: number; perPage?: number }
  ) {
    const page = await this.conversations.listInStore(storeId, options)
    const counts = await this.conversations.countsInStore(storeId)
    return {
      data: page.all().map((row) => this.summary(row)),
      meta: { ...page.getMeta(), ...counts },
    }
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
    if (!media) throw new AppException('Mídia não encontrada', 404, 'E_NOT_FOUND')
    return media
  }

  /** A file the store sent, for the panel (404 when not kept, or another store's). */
  async attachmentOf(storeId: string, conversationId: string, messageId: string) {
    const file = await this.media.attachmentInStore(storeId, conversationId, messageId)
    if (!file) throw new AppException('Arquivo não encontrado', 404, 'E_NOT_FOUND')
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
    const usage = await this.assistantUsage.today(store.id)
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
    await this.conversations.saveCopilotInStore(store.id, conversation.id, {
      upTo,
      key,
      result: out,
    } satisfies CopilotCache)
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
      // The first request may have failed after sending: it still answered.
      await this.#answeredAgain(store.id, id, repeated)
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
    this.attendant.noteReply(conversation, content, 'staff', user.id)
    await conversation.save()
    const reply = await this.messages.sendNow({
      storeId: store.id,
      conversationId: conversation.id,
      sentById: user.id,
      kind: MessageKind.STAFF_REPLY,
      dedupKey,
      to: conversation.waId,
      content,
    })
    await this.#answered(store.id, conversation, reply)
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
      // The first request may have failed after sending: it still answered.
      await this.#answeredAgain(store.id, id, repeated)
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
    conversation.lastAuthorId = user.id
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
    await this.#answered(store.id, conversation, sent)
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
      // Taking a quiet one: nobody waits (an old pause's mark stays behind).
      conversation.waitingSince = null
    }
    // Never shortens a longer pause (the store closed until it opens).
    conversation.humanUntil = takeOverUntil(
      now,
      conversation.humanNow(now) ? conversation.humanUntil : null
    )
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
    if (row.kind === MessageKind.PHONE_REPLY) {
      throw new AppException(
        'Essa mensagem foi enviada pelo celular da loja: reenvie por lá.',
        409,
        'E_SENT_FROM_PHONE'
      )
    }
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
      if (await this.messages.retry(row.id)) {
        // A person's reply that went answers the customer (the bot's doesn't).
        if (row.kind === MessageKind.STAFF_REPLY) {
          const again = await this.conversations.replyInConversationInStore(store.id, id, messageId)
          // It answers what came before it was written, not what came since.
          await this.#answered(store.id, conversation, again, row.createdAt)
        }
        changed(conversation)
      }
    }
    const now = await this.conversations.replyInConversationInStore(store.id, id, messageId)
    return await this.#present(now!)
  }

  /**
   * A message the store sent from the WhatsApp Business app on its phone
   * (coexistence's `smb_message_echoes`): kept in the customer's
   * conversation as the team's, once per wamid, with the conversation's
   * changes in the same transaction (a failure leaves nothing, and Meta's
   * new delivery does it all). A person writing on the phone pauses the bot
   * as a reply from the panel does and has read the conversation; the
   * app's own greeting or away message (`looksAutomatic`, against the
   * customer's last message or, replayed, the one it waited for) and an
   * echo older than the customer's last message don't. Only where the
   * customer wrote before (a conversation exists) and the attendant keeps
   * their messages. One whose customer's message hasn't arrived yet (a
   * delivery Meta retries) waits for it (`replayParked`). An edit or a
   * deletion of one already sent changes it at once; of one not here yet,
   * when it comes.
   */
  async echo(
    account: WhatsAppAccount,
    echo: EchoMessage,
    options: { customerAt?: DateTime | null; parked?: boolean } = {}
  ) {
    const storeId = account.storeId
    const what = echoAction(echo)
    // Not kept: its statuses aren't taken for ours not saved yet.
    const skip = () => this.messages.rememberPhoneMessage(storeId, echo.id, 'skipped')
    // Like the customer's messages: kept only while the attendant takes them.
    if (!account.attendantEnabled || !account.isUsable || what.action === 'ignore') {
      return await skip()
    }
    const at = timeOf(echo.timestamp)
    if (what.action !== 'new') {
      await skip()
      return await this.#echoChange(storeId, what, at)
    }
    const phone = echo.to ? phoneFromWaId(echo.to) : null
    if (!phone) return await skip()
    if (!(await this.conversations.findByPhoneInStore(storeId, phone))) {
      if (options.parked || !recent(at)) return await skip()
      await this.messages.rememberPhoneMessage(storeId, echo.id, 'parked')
      await park(storeId, phone, echo)
      // The customer's message may have made the conversation meanwhile.
      if (await this.conversations.findByPhoneInStore(storeId, phone)) {
        await this.replayParked(account, echo.to!)
      }
      return
    }
    // Those that waited for the customer go first (the thread is in arrival order).
    if (!options.parked) await this.replayParked(account, echo.to!)
    const sentAt = at ?? DateTime.now()

    const conversation = await db.transaction(async (trx) => {
      await this.conversations.lockWamidInStore(trx, storeId, echo.id)
      const locked = await this.conversations.lockByPhoneInStore(trx, storeId, phone)
      // An edit or deletion that came before it.
      const pending = await pendingChange(storeId, echo.id)
      const text: TextContent = { type: 'text', body: what.text }
      const content: TextContent =
        ((pending && changedContent(text, pending.change, pending.at)) as TextContent | null) ??
        text

      // The customer wrote after it (a late delivery): their message stays the news.
      const latest = sentAt >= locked.lastInboundAt
      if (latest) {
        locked.lastText = contentPreview(content).slice(0, 300) || locked.lastText
        locked.lastFrom = 'staff'
        locked.lastAuthorId = null
        locked.lastMessageAt = DateTime.now()
      }
      // The app's greeting follows the customer's message it answers (maybe not the last).
      const wrote =
        (await this.conversations.customerWroteByInStore(trx, storeId, locked.id, sentAt)) ??
        locked.lastInboundAt
      const automatic =
        looksAutomatic(sentAt, wrote) ||
        (options.customerAt ? looksAutomatic(sentAt, options.customerAt) : false)
      // A person on the store's phone answered the customer (not the app's greeting).
      if (!automatic && latest) locked.waitingSince = null
      if (!automatic) {
        // A pause that ran out is the bot's already.
        const pauseBefore: PauseState = locked.humanNow()
          ? {
              state: locked.state,
              humanUntil: locked.humanUntil?.toISO() ?? null,
              handoffReason: locked.handoffReason,
            }
          : { state: ConversationState.BOT, humanUntil: null, handoffReason: null }
        // 12 hours from when it was written (a late delivery pauses less), never shortened.
        const until = sentAt.plus({ hours: HUMAN_HOURS })
        if (!locked.humanNow()) {
          if (until > DateTime.now()) {
            locked.state = ConversationState.HUMAN
            locked.handoffReason = PHONE_HANDOFF
            locked.humanUntil = until
            locked.waitingSince = null
          }
        } else if (locked.humanUntil && locked.humanUntil < until) {
          locked.humanUntil = until
        }
        // Kept to be put back if the customer's message, arriving later, shows it was the app's.
        const paused =
          locked.state !== pauseBefore.state ||
          (locked.humanUntil?.toISO() ?? null) !== pauseBefore.humanUntil
        if (paused) content.pauseBefore = pauseBefore
        // Whoever answered on the phone read what came before it.
        if (latest) locked.seenAt = DateTime.now()
      }
      const created = await this.conversations.insertEchoInStore(trx, storeId, {
        conversationId: locked.id,
        wamid: echo.id,
        to: echo.to!,
        content,
        at: sentAt,
        // Written before the customer's message it waited for: shown before it.
        createdAt:
          options.customerAt && sentAt < options.customerAt && sentAt < DateTime.now()
            ? sentAt
            : DateTime.now(),
      })
      if (!created) return null
      await locked.useTransaction(trx).save()
      return locked
    })
    await dropPendingChange(storeId, echo.id)
    if (!conversation) return
    await this.messages.applyParkedStatuses(account, echo.id)
    changed(conversation)
  }

  /**
   * The customer's message reached the webhook (Meta's `timestamp`): the
   * phone's echoes that came before it, with no conversation yet, join it
   * now, in order, judged against it (the app's greeting reads as such).
   * Each leaves the queue once saved; one that fails is logged and dropped,
   * so the rest (and the phone's next messages) still go.
   */
  async replayParked(account: WhatsAppAccount, from: string, timestamp?: string) {
    const phone = phoneFromWaId(from)
    if (!phone) return
    // Without the conversation (the message wasn't kept) they keep waiting.
    if (!(await this.conversations.findByPhoneInStore(account.storeId, phone))) return
    const key = parkedKey(account.storeId, phone)
    const customerAt = timestamp ? timeOf(timestamp) : null
    for (let raw = await redis.lindex(key, 0); raw; raw = await redis.lindex(key, 0)) {
      try {
        await this.echo(account, JSON.parse(raw) as EchoMessage, { customerAt, parked: true })
      } catch (error) {
        logger.error(
          { err: error, storeId: account.storeId },
          'could not keep a parked phone message'
        )
      }
      await redis.lrem(key, 1, raw)
    }
  }

  /**
   * The phone edited or deleted a message of the conversation (ours too: the
   * app shows them). One not here yet (its echo is late or waits for the
   * customer) is changed when it comes; one we never keep is left alone.
   */
  async #echoChange(
    storeId: string,
    change: Exclude<EchoAction, { action: 'new' } | { action: 'ignore' }>,
    at: DateTime | null
  ) {
    const pending = { change, at: Math.floor((at ?? DateTime.now()).toSeconds()) }
    const conversationId = await db.transaction(async (trx) => {
      const result = await applyPhoneChange(trx, this.conversations, storeId, pending)
      if (result !== 'missing') return result
      await keepPendingChange(storeId, change, pending.at)
      return null
    })
    if (conversationId) changed({ storeId, id: conversationId })
  }

  /**
   * Back to unread for the team (someone opens it later), like WhatsApp's
   * "Marcar como não lida". Repeating it is harmless.
   */
  async unread(storeId: string, id: string) {
    const conversation = await this.conversations.findInStore(storeId, id)
    conversation.seenAt = null
    await conversation.save()
    changed(conversation)
    return this.summary(conversation)
  }

  /**
   * Off the inbox (and its counters), into "Arquivadas"; the customer's
   * next message brings it back. Repeating it keeps the first time. With
   * `seenUpTo` (the customer's last message the panel showed), a newer one
   * keeps it in the inbox: the summary answers `archived: false`.
   */
  async archive(storeId: string, id: string, seenUpTo: DateTime | null = null) {
    const read = await this.conversations.findInStore(storeId, id)
    await this.conversations.archiveInStore(
      storeId,
      id,
      seenUpTo ? { inbound: seenUpTo } : { received: read.lastReceivedAt ?? read.lastInboundAt }
    )
    const conversation = await this.conversations.findInStore(storeId, id)
    changed(conversation)
    return this.summary(conversation)
  }

  /** Back in the inbox. Repeating it is harmless. */
  async unarchive(storeId: string, id: string) {
    const conversation = await this.conversations.findInStore(storeId, id)
    conversation.archivedAt = null
    await conversation.save()
    changed(conversation)
    return this.summary(conversation)
  }

  /**
   * A reply of the team that went (sent, or queued for Meta's retries)
   * answers the customer: no longer waiting, unless they wrote after what
   * it read.
   */
  async #answered(
    storeId: string,
    conversation: WhatsAppConversation,
    reply: WhatsAppMessage | null | undefined,
    upTo: DateTime = conversation.lastInboundAt
  ) {
    if (!reply || reply.status === MessageStatus.FAILED || reply.status === MessageStatus.SKIPPED) {
      return
    }
    await this.conversations.answeredInStore(storeId, conversation.id, upTo)
    await conversation.refresh()
  }

  /** A repeated request's reply: answered as the first request would have (if it went). */
  async #answeredAgain(storeId: string, id: string, reply: WhatsAppMessage) {
    const conversation = await this.conversations.findInStore(storeId, id)
    if (!conversation.waitingSince) return
    await this.#answered(storeId, conversation, reply, reply.createdAt)
    if (!conversation.waitingSince) changed(conversation)
  }

  /** A person takes it: the bot keeps quiet for a while. Repeating it is harmless. */
  async pause(storeId: string, id: string) {
    const conversation = await this.conversations.findInStore(storeId, id)
    if (!conversation.humanNow()) {
      conversation.state = ConversationState.HUMAN
      conversation.handoffReason = 'Pausado pela equipe.'
      // Taking a quiet one: nobody waits (an old pause's mark stays behind).
      conversation.waitingSince = null
    }
    conversation.humanUntil = takeOverUntil(
      DateTime.now(),
      conversation.humanNow() ? conversation.humanUntil : null
    )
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
    conversation.waitingSince = null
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
    let cost: number | null = null
    let partial = false
    let turns = 0
    let audios = 0
    for (const row of await this.usage.totalsSinceInStore(store.id, since)) {
      if (row.kind === 'transcription') {
        audios += row.count
        continue
      }
      turns += row.count
      const tokens = row.tokens
      const value = usageCost(row.model, tokens, row.written, store.assistantModels ?? [])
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

/** A webhook item this recent is delivered again by Meta when it fails. */
const RECENT_SECONDS = 120

/** Meta's time (Unix seconds), or null when it doesn't say. */
function timeOf(timestamp: string) {
  const seconds = Number(timestamp)
  return Number.isFinite(seconds) && seconds > 0 ? DateTime.fromSeconds(seconds) : null
}

/** Within the time Meta delivers a failed item again (an unknown time isn't). */
const recent = (at: DateTime | null) =>
  at !== null && DateTime.now().diff(at, 'seconds').seconds < RECENT_SECONDS

/** Echoes waiting for the customer's message, per store and phone. */
const parkedKey = (storeId: string, phone: string) => `whatsapp:parked-echoes:${storeId}:${phone}`

async function park(storeId: string, phone: string, echo: EchoMessage) {
  const key = parkedKey(storeId, phone)
  await redis.multi().rpush(key, JSON.stringify(echo)).expire(key, PHONE_WAIT_SECONDS).exec()
}

/** After the commit: the conversation's screens read it again (a hint). */
function changed(conversation: Pick<WhatsAppConversation, 'storeId' | 'id'>) {
  broadcastStoreEvent({
    type: 'conversation.changed',
    storeId: conversation.storeId,
    conversationId: conversation.id,
  })
}
