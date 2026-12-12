import { brl } from '#helpers/money'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import { generateText, type LanguageModel, type ModelMessage, stepCountIs } from 'ai'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import OrderStatus from '#enums/order_status'
import PaymentMethod from '#enums/payment_method'
import StoreRole from '#enums/store_role'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { phoneFromWaId } from '#helpers/phone'
import Store from '#models/store'
import WhatsAppAccount from '#models/whatsapp_account'
import WhatsAppBotUsage from '#models/whatsapp_bot_usage'
import WhatsAppConversation, { ConversationState } from '#models/whatsapp_conversation'
import WhatsAppInboundMessage, {
  InboundStatus,
  type InboundType,
} from '#models/whatsapp_inbound_message'
import WhatsAppMessage, {
  CONVERSATION_KINDS,
  MessageKind,
  MessageStatus,
} from '#models/whatsapp_message'
import CustomerRepository from '#repositories/customer_repository'
import OrderRepository from '#repositories/order_repository'
import NotificationService from '#services/notification_service'
import OrderService from '#services/order_service'
import PaymentService from '#services/payment_service'
import PublicMenuService from '#services/public_menu_service'
import PublicOrderService from '#services/public_order_service'
import WaitTimeService from '#services/wait_time_service'
import WhatsAppMenuImageService from '#services/whatsapp_menu_image_service'
import WhatsAppMediaService from '#services/whatsapp_media_service'
import WhatsAppMessageService from '#services/whatsapp_message_service'
import { broadcastStoreEvent } from '#helpers/realtime'
import env from '#start/env'
import type { AssistantModelChoice } from '@react-menu/contracts'
import { waitPhrase } from '#kitchen/wait_estimate'
import AssistantModels, { FAKE_MODEL } from '#assistant/models'
import { tokensOf } from '#assistant/messages'
import { addLine, CartError, type CartLine, orderLines, removeLine, unitsIn } from '#attendant/cart'
import { fakeAttendantModel } from '#attendant/fake_model'
import { trimHistory } from '#attendant/history'
import {
  asksForPerson,
  type Button,
  parseButton,
  type PayChoice,
  ruleIntent,
} from '#attendant/intents'
import { ATTENDANT_PROMPT, turnContext } from '#attendant/prompt'
import {
  cartSummary,
  hours,
  categoryItems,
  categoryList,
  menuCard,
  menuMessage,
  type MenuCategory,
  type OrderFacts,
  orderPlaced,
  orderStatus,
  payChoice,
  type Reply,
  replies,
  type StoreFacts,
  text,
  wait,
  welcome,
  withQuickReplies,
} from '#attendant/replies'
import { attendantTools, AttendantToolError, type AttendantSession } from '#attendant/tools'
import Transcriber from '#attendant/transcriber'
import { quietFor, turnWait } from '#attendant/turn_timing'
import WhatsAppClient, { MediaTooLargeError } from '#whatsapp/client'
import type { InboundMessage } from '#whatsapp/webhook'

/** How long a turn may hold its conversation (a crashed one frees it after this). */
const BUSY_SECONDS = 240
/** A person who takes over (or is called) has the conversation this long. */
export const HUMAN_HOURS = 12
/** The menu's pages went this recently: asked again, only its card goes (not every photo twice). */
const MENU_AGAIN_MINUTES = 10
/** A conversation quiet this long starts over (cart and AI history). */
const FRESH_AFTER_HOURS = 12
const DEFAULT_DAILY_LIMIT = 300
/** AI turns of one phone per day. */
export const PHONE_DAILY_LIMIT = 40
/** Model calls per turn. */
const MAX_STEPS = 8
/** A voice note this size is ~4 minutes of WhatsApp's opus. */

/** The conversation's lease; `lost` once another turn took it over (this one ran past it). */
type Lease = { until: Date; lost?: boolean }

/** The model of the attendant's turns ("fake:…" in development, without a choice). */
type AttendantModel = { id: string; model: LanguageModel; choice: AssistantModelChoice | null }

/** What a webhook message is, for the inbound row. */
function inboundOf(message: InboundMessage): {
  type: InboundType
  text: string | null
  buttonId: string | null
  mediaId: string | null
} {
  if (message.type === 'text') {
    return { type: 'text', text: message.text?.body ?? '', buttonId: null, mediaId: null }
  }
  if (message.type === 'interactive') {
    const reply = message.interactive?.button_reply ?? message.interactive?.list_reply
    return {
      type: 'button',
      text: reply?.title ?? null,
      buttonId: reply?.id ?? null,
      mediaId: null,
    }
  }
  if (message.type === 'button') {
    return { type: 'text', text: message.button?.text ?? '', buttonId: null, mediaId: null }
  }
  if (message.type === 'audio' && message.audio?.id) {
    return { type: 'audio', text: null, buttonId: null, mediaId: message.audio.id }
  }
  if (message.type === 'image' && message.image?.id) {
    const caption = message.image.caption?.trim().slice(0, 2000) || null
    return { type: 'image', text: caption, buttonId: null, mediaId: message.image.id }
  }
  return { type: 'other', text: null, buttonId: null, mediaId: null }
}

/** The Idempotency-Key of the order placed from a cart version. */
const orderKey = (conversation: WhatsAppConversation, version: number) =>
  `whatsapp:${conversation.id}:${version}`

/** Webhook message types the attendant neither answers nor shows. */
const SILENT_TYPES = new Set(['reaction', 'system', 'ephemeral'])

/** The inbox's preview of a customer's message. */
function previewOf(inbound: { type: InboundType; text: string | null }) {
  if (inbound.type === 'audio') return '🎤 Áudio'
  if (inbound.type === 'image') return `📷 ${inbound.text ?? 'Foto'}`.slice(0, 300)
  return inbound.text?.slice(0, 300) ?? null
}

const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] || null

/** The order's name: the WhatsApp profile's, when it has one worth the name. */
function customerName(profile: string | null) {
  const name = profile?.replace(/\s+/g, ' ').trim().slice(0, 80) ?? ''
  return name.length >= 2 ? name : 'Cliente WhatsApp'
}

/** "aberta até hoje às 22:00" / "fechada, abre sábado às 10:00", for the model's context. */
function storeStatus(facts: StoreFacts) {
  if (facts.isOpen) return facts.closesAt ? `aberta até ${facts.closesAt}` : 'aberta'
  return facts.opensAt ? `fechada, abre ${facts.opensAt}` : 'fechada'
}

/** What a reply says, for the inbox's preview. */
export function replyPreview(reply: { type: string; body?: string; interactive?: unknown }) {
  if (reply.type === 'text') return reply.body ?? ''
  const interactive = reply.interactive as { body?: { text?: string } } | undefined
  return interactive?.body?.text ?? ''
}

/** After the commit: the conversation's screens read it again (a hint, ADR 0030). */
function changedConversation(conversation: WhatsAppConversation) {
  broadcastStoreEvent({
    type: 'conversation.changed',
    storeId: conversation.storeId,
    conversationId: conversation.id,
  })
}

/** A rows-changed count from pg (a number, or a list). */
const changed = (result: unknown) =>
  Number(Array.isArray(result) ? result.length : (result ?? 0)) > 0

/**
 * The WhatsApp attendant (ADR 0030): customers' messages to a store's
 * number become turns (`RunAttendantTurn`) answered by rules, buttons and,
 * where the store turned it on, its own AI model with the customer's tools.
 * Orders are placed only by the customer's "Confirmar" and payment choice.
 */
@inject()
export default class WhatsAppAttendantService {
  constructor(
    private client: WhatsAppClient,
    private messages: WhatsAppMessageService,
    private models: AssistantModels,
    private transcriber: Transcriber,
    private orders: OrderService,
    private publicOrders: PublicOrderService,
    private payments: PaymentService,
    private waits: WaitTimeService,
    private menus: PublicMenuService,
    private notifications: NotificationService,
    private customers: CustomerRepository,
    private orderRepo: OrderRepository,
    private menuImages: WhatsAppMenuImageService,
    private media: WhatsAppMediaService
  ) {}

  // ─── Inbound ────────────────────────────────────────────────────────────

  /**
   * A customer's message from the webhook (after the history sign-in had
   * its look). Saved once per wamid; the turn runs a few seconds later.
   * Returns the conversation to run, or null (off, duplicate, a person has it).
   */
  async receive(account: WhatsAppAccount, message: InboundMessage, profileName?: string | null) {
    if (!account.attendantEnabled || !account.isUsable || !message.from) return null
    // Reactions (and their removal) and system notices aren't the customer talking.
    if (SILENT_TYPES.has(message.type)) return null
    const phone = phoneFromWaId(message.from)
    if (!phone) return null
    const inbound = inboundOf(message)
    const at = DateTime.fromSeconds(Number(message.timestamp) || Date.now() / 1000)

    const conversation = await this.#upsertConversation(account.storeId, phone, message.from, {
      at,
      profileName: profileName?.trim().slice(0, 120) || null,
      lastText: previewOf(inbound),
    })

    const [row] = await db
      .knexQuery()
      .table('whatsapp_inbound_messages')
      .insert({
        store_id: account.storeId,
        conversation_id: conversation.id,
        wamid: message.id,
        type: inbound.type,
        text: inbound.text,
        button_id: inbound.buttonId,
        media_id: inbound.mediaId,
        reply_to_wamid: message.context?.id?.slice(0, 255) ?? null,
        status: conversation.humanNow() ? InboundStatus.IGNORED : InboundStatus.PENDING,
        created_at: new Date(),
      })
      .onConflict('wamid')
      .ignore()
      .returning('id')
    if (row) changedConversation(conversation)
    if (conversation.humanNow()) {
      // No turn will read it: its audio or photo is kept (and heard) for the team.
      // Also when Meta delivers it again (the first dispatch may have failed; deduplicated).
      if (inbound.mediaId) {
        const again = row
          ? null
          : await db
              .from('whatsapp_inbound_messages')
              .where('wamid', message.id)
              .select('id')
              .first()
        const id = row ? Number(row.id ?? row) : again?.id
        if (id) {
          const { default: SaveWhatsAppMedia } = await import('#jobs/save_whatsapp_media')
          await SaveWhatsAppMedia.forMessage(Number(id))
        }
      }
      return null
    }
    // Meta delivered it again: run the turn only if it was never answered
    // (the dispatch failed after the insert, and the webhook answered 500).
    if (!row) {
      const pending = await db
        .from('whatsapp_inbound_messages')
        .where('wamid', message.id)
        .where('status', InboundStatus.PENDING)
        .first()
      if (!pending) return null
    }

    const { default: RunAttendantTurn } = await import('#jobs/run_attendant_turn')
    await RunAttendantTurn.afterMessage(conversation.id, quietFor(inbound.type))
    return conversation
  }

  /**
   * The store and phone's conversation, created on the first message. One
   * quiet for hours starts over (cart and AI history), and a person's time
   * that ran out gives it back to the bot.
   */
  async #upsertConversation(
    storeId: string,
    phone: string,
    waId: string,
    input: { at: DateTime; profileName: string | null; lastText: string | null }
  ) {
    await db
      .knexQuery()
      .table('whatsapp_conversations')
      .insert({
        store_id: storeId,
        phone,
        wa_id: waId,
        profile_name: input.profileName,
        state: ConversationState.BOT,
        last_inbound_at: input.at.toJSDate(),
        created_at: new Date(),
        updated_at: new Date(),
      })
      .onConflict(['store_id', 'phone'])
      .ignore()

    return await db.transaction(async (trx) => {
      const conversation = await WhatsAppConversation.query({ client: trx })
        .where({ storeId, phone })
        .forUpdate()
        .firstOrFail()
      const now = DateTime.now()
      if (conversation.lastInboundAt < now.minus({ hours: FRESH_AFTER_HOURS })) {
        conversation.cart = []
        conversation.cartVersion += 1
        conversation.aiMessages = []
      }
      if (conversation.state === ConversationState.HUMAN && !conversation.humanNow(now)) {
        conversation.state = ConversationState.BOT
        conversation.humanUntil = null
        conversation.handoffReason = null
      }
      if (input.at > conversation.lastInboundAt) conversation.lastInboundAt = input.at
      conversation.waId = waId
      if (input.profileName) conversation.profileName = input.profileName
      if (input.lastText) {
        conversation.lastText = input.lastText
        conversation.lastFrom = 'customer'
      }
      conversation.lastMessageAt = now
      await conversation.useTransaction(trx).save()
      return conversation
    })
  }

  // ─── Turn ───────────────────────────────────────────────────────────────

  /**
   * Answers what the conversation has pending, one turn at a time (the
   * lease): 'busy' when another turn has it (the job tries again later).
   * With `quiet` (the job), it first waits for the customer to pause
   * (`turnWait`): `{ wait }` says how many seconds to try again in.
   */
  async runTurn(
    conversationId: string,
    options: { quiet?: boolean } = {}
  ): Promise<'done' | 'busy' | { wait: number }> {
    const lease = await this.#claim(conversationId)
    if (!lease) return 'busy'
    try {
      // Messages that arrive while a turn runs are answered by the next round.
      for (let round = 0; round < 5; round++) {
        const pending = await WhatsAppInboundMessage.query()
          .where({ conversationId, status: InboundStatus.PENDING })
          .orderBy('id')
        if (pending.length === 0 || lease.lost) break
        if (options.quiet) {
          const seconds = turnWait(
            pending.map((row) => ({ type: row.type, at: row.createdAt.toJSDate() })),
            new Date()
          )
          if (seconds > 0) return { wait: seconds }
        }
        await this.#answer(conversationId, pending, lease)
      }
    } finally {
      await this.#release(conversationId, lease)
    }
    return 'done'
  }

  async #answer(conversationId: string, pending: WhatsAppInboundMessage[], lease: Lease) {
    const conversation = await WhatsAppConversation.findOrFail(conversationId)
    const account = await WhatsAppAccount.findBy('storeId', conversation.storeId)
    const ids = pending.map((row) => row.id)
    const markAll = (status: InboundStatus) =>
      WhatsAppInboundMessage.query().whereIn('id', ids).update({ status })

    if (
      !account?.attendantEnabled ||
      !account.isUsable ||
      conversation.humanNow() ||
      !conversation.windowOpen()
    ) {
      await markAll(InboundStatus.IGNORED)
      await this.#keepLater(pending)
      return
    }
    const store = await Store.findOrFail(conversation.storeId)

    // Blue ticks and "digitando…" while the turn runs (best effort).
    try {
      await this.client.markRead(
        account.accessToken,
        account.phoneNumberId,
        pending.at(-1)!.wamid,
        true
      )
    } catch (error) {
      logger.warn({ err: error, storeId: store.id }, 'WhatsApp: could not mark a message read')
    }

    const turn = new Turn(
      this,
      account,
      store,
      conversation,
      await this.#firstContact(conversation)
    )
    const out: Reply[] = []
    let words: string[] = []
    const flush = async () => {
      if (words.length === 0) return
      out.push(...(await turn.text(words.join('\n'))))
      words = []
    }
    for (const row of pending) {
      if (row.type === 'button') {
        const button = parseButton(row.buttonId)
        if (button) {
          await flush()
          out.push(...(await turn.button(button)))
          continue
        }
        if (row.text) words.push(row.text)
      } else if (row.type === 'text') {
        if (row.text?.trim()) words.push(row.text.trim())
      } else if (row.type === 'image') {
        // Kept for the team; its caption is read like text.
        await this.#keep(row)
        if (row.text?.trim()) words.push(row.text.trim())
        else {
          await flush()
          out.push(replies.unsupported())
        }
      } else if (row.type === 'audio') {
        const heard = await this.#transcribe(store, conversation, row)
        if (typeof heard === 'string') words.push(heard)
        else {
          await flush()
          out.push(heard)
        }
      } else {
        await flush()
        out.push(replies.unsupported())
      }
      await this.#extend(conversationId, lease)
    }
    await flush()

    // Ran past its lease: the turn that took it over answers these messages.
    if (!(await this.#extend(conversationId, lease))) {
      logger.warn(
        { conversationId },
        'WhatsApp attendant: a turn lost its lease; its answer is dropped'
      )
      return
    }
    // A person took the conversation while the turn ran (answered from the
    // panel, or paused it): the bot keeps quiet.
    // (Not this turn's own hand-over: its notice still goes.)
    const now = await WhatsAppConversation.findOrFail(conversationId)
    if (now.humanNow() && !conversation.humanNow()) {
      await markAll(InboundStatus.IGNORED)
      await conversation.save()
      return
    }

    // Handled before sending: a turn run again never answers twice (the
    // replies' dedup keys also come from these messages).
    await markAll(InboundStatus.HANDLED)
    if (out.length) this.noteReply(conversation, out.at(-1)!, 'bot')
    await conversation.save()
    const key = pending.at(-1)!.wamid
    for (const [index, reply] of out.entries()) {
      await this.messages.sendNow({
        storeId: store.id,
        conversationId: conversation.id,
        kind: MessageKind.CHAT_REPLY,
        dedupKey: `chat:${key}:${index}`,
        to: conversation.waId,
        content: reply,
      })
    }
    changedConversation(conversation)
  }

  /** The inbox's preview: the latest message out and who wrote it. */
  noteReply(conversation: WhatsAppConversation, reply: Reply, from: 'bot' | 'staff') {
    conversation.lastText = replyPreview(reply).slice(0, 300) || conversation.lastText
    conversation.lastFrom = from
    conversation.lastMessageAt = DateTime.now()
  }

  /** Nothing went to this customer in the last hours: the welcome brings the menu. */
  async #firstContact(conversation: WhatsAppConversation) {
    const recent = await WhatsAppMessage.query()
      .where('conversationId', conversation.id)
      .whereIn('kind', CONVERSATION_KINDS)
      .where('createdAt', '>', DateTime.now().minus({ hours: FRESH_AFTER_HOURS }).toJSDate())
      .first()
    return !recent
  }

  /** The menu's picture on the store's number, or null (the card goes without it). */
  async menuImageId(store: Store, account: WhatsAppAccount) {
    return await this.menuImages.mediaId(store, account)
  }

  /** Every page of the menu on Meta, in order (null: the link only). */
  async menuPages(store: Store, account: WhatsAppAccount) {
    return await this.menuImages.pages(store, account)
  }

  /**
   * The pages for this conversation's next menu: all of them (a carousel),
   * or only the cover when its last carousel, within a day, didn't go (Meta
   * refused it): the card with the link then still reaches the customer.
   */
  async menuPagesFor(store: Store, account: WhatsAppAccount, conversation: WhatsAppConversation) {
    const pages = await this.menuPages(store, account)
    if (!pages || pages.length < 2) return pages
    const last = await WhatsAppMessage.query()
      .where({ storeId: conversation.storeId, conversationId: conversation.id })
      .where('createdAt', '>=', DateTime.now().minus({ hours: 24 }).toJSDate())
      .whereRaw("content->>'menu' = 'true'")
      .orderBy('createdAt', 'desc')
      .first()
    const refused =
      last?.content.type === 'interactive' &&
      (last.content.interactive as { type?: string }).type === 'carousel' &&
      (last.status === MessageStatus.FAILED || last.status === MessageStatus.SKIPPED)
    return refused ? pages.slice(0, 1) : pages
  }

  /**
   * Whether the menu with its pages went to this conversation since then
   * (by us or the team; not failed ones): the message marked `menu`, or
   * the pages sent as photos before the carousel.
   */
  async menuSentSince(conversation: WhatsAppConversation, since: DateTime) {
    const sent = await WhatsAppMessage.query()
      .where({ storeId: conversation.storeId, conversationId: conversation.id })
      .where('createdAt', '>=', since.toJSDate())
      .whereNotIn('status', [MessageStatus.FAILED, MessageStatus.SKIPPED])
      .where((query) =>
        query.whereRaw("content->>'menu' = 'true'").orWhereRaw("content->>'menuPage' is not null")
      )
      .first()
    return sent !== null
  }

  /** An audio's words, or the reply that says why it can't be heard. */
  async #transcribe(
    store: Store,
    conversation: WhatsAppConversation,
    row: WhatsAppInboundMessage
  ): Promise<string | Reply> {
    if (!this.transcriber.providerFor(store) || !row.mediaId) {
      await this.#keep(row)
      return replies.audioUnavailable()
    }
    try {
      const heard = await this.#hear(store, conversation.id, row)
      if (heard === null) return replies.audioUnavailable()
      if (!heard) return replies.audioNotUnderstood()
      conversation.lastText = `🎤 ${heard}`.slice(0, 300)
      return heard
    } catch (error) {
      if (error instanceof MediaTooLargeError) return replies.audioTooLong()
      logger.warn({ err: error, storeId: store.id }, 'WhatsApp attendant: audio not transcribed')
      // The job tries again for the team (keeps it, hears it, retries Meta).
      await this.#keepLater([row])
      return replies.audioNotUnderstood()
    }
  }

  /**
   * An audio's transcript, saved on its row; the audio itself is kept for
   * the team to hear (`WhatsAppMediaService`). Null: no key to hear it with,
   * or no audio; '' when nothing was understood.
   */
  async #hear(store: Store, conversationId: string, row: WhatsAppInboundMessage) {
    if (row.text !== null) return row.text
    const audio = await this.media.bytesOf(row)
    if (!audio || !this.transcriber.providerFor(store)) return null
    const heard = await this.transcriber.transcribe(
      store,
      audio.bytes,
      await this.#menuNames(store)
    )
    if (!heard) return null
    await WhatsAppBotUsage.create({
      storeId: store.id,
      conversationId,
      kind: 'transcription',
      model: heard.model,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    })
    // '' records that nothing was understood: the panel stops waiting for it.
    row.text = heard.text.slice(0, 2000)
    await row.save()
    return row.text
  }

  /**
   * An audio that arrived while a person had the conversation: transcribed
   * all the same, so the team reads it next to the audio (no answer goes out).
   */
  async hearForTeam(row: WhatsAppInboundMessage) {
    const store = await Store.find(row.storeId)
    if (!store) return
    // Paid per audio: the same daily limits as the bot's turns.
    const used = await this.transcriptionsToday(store.id, row.conversationId)
    if (used.store >= this.dailyLimit() || used.phone >= PHONE_DAILY_LIMIT) {
      row.text = ''
      await row.save()
      return
    }
    const heard = await this.#hear(store, row.conversationId, row)
    if (!heard) return
    // The preview reads it, unless something newer came since (one conditional update).
    await WhatsAppConversation.query()
      .where('id', row.conversationId)
      .where('lastFrom', 'customer')
      .where('lastText', '🎤 Áudio')
      .update({ lastText: `🎤 ${heard}`.slice(0, 300) })
  }

  /** A customer's media changed (kept, heard or given up): the panels read the conversation again. */
  async mediaChanged(row: WhatsAppInboundMessage) {
    const conversation = await WhatsAppConversation.find(row.conversationId)
    if (conversation) changedConversation(conversation)
  }

  /** Audios heard today: the store's and the phone's. */
  async transcriptionsToday(storeId: string, conversationId: string) {
    const since = DateTime.now().setZone(BUSINESS_TIMEZONE).startOf('day').toJSDate()
    const [row] = await db
      .from('whatsapp_bot_usages')
      .where({ store_id: storeId, kind: 'transcription' })
      .where('created_at', '>=', since)
      .select(
        db.raw('count(*)::int as store'),
        db.raw('count(*) filter (where conversation_id = ?)::int as phone', [conversationId])
      )
    return { store: Number(row?.store ?? 0), phone: Number(row?.phone ?? 0) }
  }

  /** Media that no turn reads (a person took over, or it failed in the turn): the job keeps it. */
  async #keepLater(rows: WhatsAppInboundMessage[]) {
    const { default: SaveWhatsAppMedia } = await import('#jobs/save_whatsapp_media')
    for (const row of rows) {
      if (row.mediaId && !row.mediaProblem) await SaveWhatsAppMedia.forMessage(row.id)
    }
  }

  /** Best effort: a customer's photo or audio kept for the team. */
  async #keep(row: WhatsAppInboundMessage) {
    try {
      await this.media.bytesOf(row)
    } catch (error) {
      if (!(error instanceof MediaTooLargeError)) {
        logger.warn({ err: error, storeId: row.storeId }, 'WhatsApp: media not kept')
        await this.#keepLater([row])
      }
    }
  }

  async #menuNames(store: Store) {
    const { categories } = await this.menus.menu(store.slug, undefined, { track: false })
    return categories.flatMap((category) => [
      ...category.items.map((item) => item.name),
      ...category.items.flatMap((item) =>
        item.optionGroups.flatMap((group) => group.options.map((option) => option.name))
      ),
    ])
  }

  // ─── What the turn reads ────────────────────────────────────────────────

  menuUrl(store: Store) {
    const base = env.get('FRONTEND_URL').replace(/\/$/, '')
    return store.isDefault ? `${base}/` : `${base}/${store.slug}`
  }

  orderUrl(token: string) {
    return `${env.get('FRONTEND_URL').replace(/\/$/, '')}/pedido/${token}`
  }

  async storeFacts(store: Store): Promise<StoreFacts> {
    const when = (iso: string | null) => {
      if (!iso) return null
      const at = DateTime.fromISO(iso).setZone(BUSINESS_TIMEZONE).setLocale('pt-BR')
      const today = DateTime.now().setZone(BUSINESS_TIMEZONE)
      const day = at.hasSame(today, 'day')
        ? 'hoje'
        : at.hasSame(today.plus({ days: 1 }), 'day')
          ? 'amanhã'
          : at.toFormat('cccc')
      return `${day} às ${at.toFormat('HH:mm')}`
    }
    const estimate = await this.waits.forNewOrder(store)
    return {
      name: store.name,
      isOpen: store.isOpen,
      closesAt: when(store.closesAt),
      opensAt: when(store.opensAt),
      openingHours: store.scheduleEnabled ? store.openingHours : null,
      address: store.address,
      menuUrl: this.menuUrl(store),
      waitMinutes: estimate.minutes,
    }
  }

  /** The phone's latest orders in the store, newest first. */
  async ordersOf(store: Store, phone: string, limit = 3): Promise<OrderFacts[]> {
    const orders = await this.orderRepo.findByCustomersInStore(
      store.id,
      this.customers.idsByPhoneInStore(store.id, phone),
      limit
    )
    const facts: OrderFacts[] = []
    for (const order of orders) {
      const estimate = await this.waits.forOrder(order, store)
      facts.push({
        number: order.number,
        status: order.status,
        total: order.total,
        url: this.orderUrl(order.publicToken),
        waitPhrase: estimate ? waitPhrase(estimate) : null,
        awaitingPayment:
          order.status === OrderStatus.PENDING_PAYMENT &&
          order.paymentMethod !== PaymentMethod.COUNTER,
      })
    }
    return facts
  }

  /** The categories with something on sale now, their items in the menu's order. */
  async menuCategories(store: Store): Promise<MenuCategory[]> {
    const { categories } = await this.menus.menu(store.slug, undefined, { track: false })
    return categories
      .map((category) => ({
        id: category.id,
        name: category.name,
        items: category.items
          .filter((item) => item.isAvailable)
          .map((item) => ({
            name: item.name,
            price: item.price,
            listPrice: item.listPrice,
            description: item.description,
          })),
      }))
      .filter((category) => category.items.length > 0)
  }

  /** The menu as the model reads it: what is on sale, groups once each. */
  async menuForModel(store: Store) {
    const { categories } = await this.menus.menu(store.slug, undefined, { track: false })
    const groups: Record<string, unknown> = {}
    const unavailable: string[] = []
    const result = categories
      .map((category) => ({
        nome: category.name,
        itens: category.items
          .filter((item) => {
            if (!item.isAvailable) unavailable.push(item.name)
            return item.isAvailable
          })
          .map((item) => {
            for (const group of item.optionGroups) {
              groups[group.id] ??= {
                nome: group.name,
                minChoices: group.minChoices,
                maxChoices: group.maxChoices,
                repetir: group.allowRepeat,
                ...(group.pickPrices && { precoPorEscolha: group.pickPrices }),
                opcoes: group.options
                  .filter((option) => option.isAvailable)
                  .map((option) => ({ id: option.id, nome: option.name, preco: option.price })),
              }
            }
            return {
              id: item.id,
              nome: item.name,
              preco: item.price,
              ...(item.popularToday && { maisPedidoHoje: true }),
              ...(item.isNew && { novo: true }),
              ...(item.listPrice !== null && { precoAntes: item.listPrice }),
              ...(item.promotion && { promocao: item.promotion.label }),
              ...(item.description && { descricao: item.description.slice(0, 160) }),
              ...(item.optionGroups.length && {
                grupos: item.optionGroups.map((group) => group.id),
              }),
              ...(item.addons.some((addon) => addon.isAvailable) && {
                adicionais: item.addons
                  .filter((addon) => addon.isAvailable)
                  .map((addon) => ({ id: addon.id, nome: addon.name, preco: addon.price })),
              }),
            }
          }),
      }))
      .filter((category) => category.itens.length > 0)
    return { categorias: result, grupos: groups, indisponiveis: unavailable }
  }

  /** The store's ways to pay an order placed here, in the buttons' order. */
  payChoices(store: Store): PayChoice[] {
    const methods = this.payments.checkoutMethods(store)
    return (['pix', 'card', 'counter'] as const).filter((method) =>
      methods.includes(method as PaymentMethod)
    )
  }

  /** The cart priced by the API, or the reason it can't be ordered. */
  async review(store: Store, cart: CartLine[]) {
    return await this.orders.review(store, orderLines(cart))
  }

  /** The order of a confirmed cart: placed once per conversation and cart version. */
  async place(
    store: Store,
    conversation: WhatsAppConversation,
    method: PayChoice,
    version: number
  ) {
    const placed = await this.publicOrders.place(
      store,
      {
        customer: {
          name: customerName(conversation.profileName),
          phone: conversation.phone,
        },
        paymentMethod: method as 'pix' | 'card' | 'counter',
        lines: orderLines(conversation.cart),
        // The customer is talking to the store on WhatsApp: the notices go there.
        whatsappOptIn: true,
      },
      orderKey(conversation, version)
    )
    return placed
  }

  /** Whether the cart of `version` became an order. */
  async placedVersion(store: Store, conversation: WhatsAppConversation, version: number) {
    const order = await db
      .from('orders')
      .where({ store_id: store.id, idempotency_key: orderKey(conversation, version) })
      .select('id')
      .first()
    return Boolean(order)
  }

  // ─── Hand-over ──────────────────────────────────────────────────────────

  /** The bot steps aside for a person and tells the front of house. */
  async handOver(conversation: WhatsAppConversation, reason: string) {
    conversation.state = ConversationState.HUMAN
    conversation.humanUntil = DateTime.now().plus({ hours: HUMAN_HOURS })
    conversation.handoffReason = reason.slice(0, 300)
    await conversation.save()
    try {
      await this.notifications.notifyStoreMembers(
        conversation.storeId,
        'whatsapp.handoff',
        {
          storeId: conversation.storeId,
          conversationId: conversation.id,
          customerName: conversation.profileName ?? 'Um cliente',
          reason: conversation.handoffReason,
        },
        { roles: [StoreRole.MANAGER, StoreRole.ATTENDANT] }
      )
    } catch (error) {
      logger.error({ err: error, storeId: conversation.storeId }, 'could not tell the hand-over')
    }
    changedConversation(conversation)
  }

  // ─── AI ─────────────────────────────────────────────────────────────────

  /** The attendant's model, or null (the AI is off, or the store has none). */
  modelFor(store: Store, account: WhatsAppAccount): AttendantModel | null {
    if (!account.attendantAi) return null
    const resolved =
      this.models.resolve(store, account.attendantModel) ?? this.models.resolve(store)
    if (!resolved) return null
    if (resolved.choice.id === FAKE_MODEL.id) {
      return { id: 'fake:atendente-de-teste', model: fakeAttendantModel(), choice: null }
    }
    return { id: resolved.choice.id, model: resolved.model, choice: resolved.choice }
  }

  /** AI turns today: the store's and the phone's. */
  async turnsToday(storeId: string, conversationId: string) {
    const since = DateTime.now().setZone(BUSINESS_TIMEZONE).startOf('day').toJSDate()
    const [row] = await db
      .from('whatsapp_bot_usages')
      .where({ store_id: storeId, kind: 'chat' })
      .where('created_at', '>=', since)
      .select(
        db.raw('count(*)::int as store'),
        db.raw('count(*) filter (where conversation_id = ?)::int as phone', [conversationId])
      )
    return { store: Number(row?.store ?? 0), phone: Number(row?.phone ?? 0) }
  }

  dailyLimit() {
    return env.get('WHATSAPP_ATTENDANT_DAILY_LIMIT') ?? DEFAULT_DAILY_LIMIT
  }

  /** One AI turn: the model with the customer's tools; returns its text and what to send after. */
  async aiTurn(
    store: Store,
    conversation: WhatsAppConversation,
    choice: AttendantModel,
    words: string,
    session: AttendantSession,
    facts: StoreFacts
  ) {
    const user: ModelMessage = {
      role: 'user',
      content: `${turnContext({
        storeName: store.name,
        customerName: conversation.profileName,
        storeStatus: storeStatus(facts),
        cartUnits: unitsIn(conversation.cart),
      })}\n\n${words}`,
    }
    const usage = await WhatsAppBotUsage.create({
      storeId: store.id,
      conversationId: conversation.id,
      kind: 'chat',
      model: choice.id,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    })
    // The tools change the cart as the model goes: a failed turn puts it back,
    // so the cart never holds what the customer was never told about.
    const before = { cart: conversation.cart, cartVersion: conversation.cartVersion }
    let result: Awaited<ReturnType<typeof generateText<ReturnType<typeof attendantTools>>>>
    try {
      result = await generateText({
        model: choice.model,
        system: ATTENDANT_PROMPT,
        messages: [...conversation.aiMessages, user],
        tools: attendantTools(session),
        stopWhen: stepCountIs(MAX_STEPS),
        maxOutputTokens: 2000,
        reasoning: 'low',
        providerOptions: choice.choice ? this.models.providerOptions(choice.choice, 'fast') : {},
        abortSignal: AbortSignal.timeout(90_000),
      })
    } catch (error) {
      conversation.merge(before)
      // Nothing answered: it doesn't count toward the limits.
      await usage.delete()
      throw error
    }
    const tokens = tokensOf(result.totalUsage)
    usage.merge({
      inputTokens: tokens.input,
      outputTokens: tokens.output,
      reasoningTokens: tokens.reasoning,
      cacheReadTokens: tokens.cachedInput,
      cacheWriteTokens: result.totalUsage.inputTokenDetails?.cacheWriteTokens ?? 0,
    })
    await usage.save()
    conversation.aiMessages = trimHistory([
      ...conversation.aiMessages,
      user,
      ...result.responseMessages,
    ])
    return result.text.trim()
  }

  /** Notes in the AI's history what happened outside it (a button, an order). */
  remember(conversation: WhatsAppConversation, note: string) {
    if (!conversation.aiMessages.length) return
    conversation.aiMessages = trimHistory([
      ...conversation.aiMessages,
      { role: 'user', content: `[${note}]` },
      { role: 'assistant', content: 'Certo.' },
    ])
  }

  // ─── Lease ──────────────────────────────────────────────────────────────

  async #claim(id: string): Promise<Lease | null> {
    const now = new Date()
    const until = DateTime.now().plus({ seconds: BUSY_SECONDS }).toJSDate()
    const updated = await db
      .from('whatsapp_conversations')
      .where('id', id)
      .where((query) => query.whereNull('busy_until').orWhere('busy_until', '<', now))
      .update({ busy_until: until })
    return changed(updated) ? { until } : null
  }

  /** Holds the lease a while longer; false when another turn took it meanwhile. */
  async #extend(id: string, lease: Lease) {
    if (lease.lost) return false
    const until = DateTime.now().plus({ seconds: BUSY_SECONDS }).toJSDate()
    const updated = await db
      .from('whatsapp_conversations')
      .where({ id, busy_until: lease.until })
      .update({ busy_until: until })
    if (!changed(updated)) {
      lease.lost = true
      return false
    }
    lease.until = until
    return true
  }

  async #release(id: string, lease: Lease) {
    await db
      .from('whatsapp_conversations')
      .where({ id, busy_until: lease.until })
      .update({ busy_until: null })
  }
}

/**
 * One turn of a conversation: the buttons and words of the pending
 * messages, answered in order. Changes go on the conversation, saved by the
 * service before the replies are sent.
 */
class Turn {
  constructor(
    private service: WhatsAppAttendantService,
    private account: WhatsAppAccount,
    private store: Store,
    private conversation: WhatsAppConversation,
    /** Nothing went to this customer in the last hours. */
    private firstContact: boolean
  ) {}

  /** The menu's pages are looked up once per turn at most (and only when asked for). */
  #pages?: Promise<string[] | null>
  private pages() {
    this.#pages ??= this.service.menuPagesFor(this.store, this.account, this.conversation)
    return this.#pages
  }

  private async imageId() {
    const pages = await this.pages()
    return pages?.[0] ?? null
  }

  /**
   * The menu with its pages (a carousel); asked again a moment later (a tap
   * on "Ver cardápio" while it arrived, or wanting it another way), the
   * categories in a list, or the card when there are none.
   */
  private async menu(): Promise<Reply[]> {
    const facts = await this.facts()
    if (await this.menuJustSent()) {
      const categories = await this.service.menuCategories(this.store)
      return [
        categories.length ? categoryList(facts, categories) : menuCard(facts, Boolean(this.ai)),
      ]
    }
    // Asked twice in one burst (a tap and "manda o cardápio"): the pages go once.
    this.#menuJustSent = Promise.resolve(true)
    return [menuMessage(facts, Boolean(this.ai), await this.pages())]
  }

  /** The pages went a moment ago, or already in this turn's replies. */
  #menuJustSent?: Promise<boolean>
  private menuJustSent() {
    this.#menuJustSent ??= this.service.menuSentSince(
      this.conversation,
      DateTime.now().minus({ minutes: MENU_AGAIN_MINUTES })
    )
    return this.#menuJustSent
  }

  /** The welcome; the first one of a conversation brings the menu's picture. */
  private async welcome(ai: boolean): Promise<Reply> {
    const imageId = this.firstContact ? await this.imageId() : null
    this.firstContact = false
    return welcome(await this.facts(), firstName(this.conversation.profileName), ai, { imageId })
  }

  #facts?: StoreFacts
  private async facts() {
    this.#facts ??= await this.service.storeFacts(this.store)
    return this.#facts
  }

  private get ai() {
    return this.service.modelFor(this.store, this.account)
  }

  /** What the customer wrote (or said), all the messages of the burst together. */
  async text(words: string): Promise<Reply[]> {
    if (asksForPerson(words)) return await this.handOver('O cliente pediu para falar com alguém.')
    const choice = this.ai
    // A first "oi" gets the welcome with the menu, without spending a model turn.
    if (this.firstContact && ruleIntent(words) === 'greeting' && words.length <= 40) {
      const reply = await this.welcome(Boolean(choice))
      this.service.remember(this.conversation, 'Enviamos as boas-vindas com o cardápio.')
      return [reply]
    }
    if (choice) {
      if (await this.aiAnswers()) return await this.withAi(choice, words)
      return await this.byRules(words, true)
    }
    return await this.byRules(words, false)
  }

  /** The AI answers the customer's next words: a model, and under the day's limits. */
  private async aiAnswers() {
    if (!this.ai) return false
    const used = await this.service.turnsToday(this.store.id, this.conversation.id)
    return used.store < this.service.dailyLimit() && used.phone < PHONE_DAILY_LIMIT
  }

  /** Without the AI (or past its limits): keywords, else the welcome. */
  private async byRules(words: string, overLimit: boolean): Promise<Reply[]> {
    const facts = await this.facts()
    switch (ruleIntent(words)) {
      case 'menu':
        return await this.menu()
      case 'hours':
        return [hours(facts)]
      case 'wait':
        return [wait(facts)]
      case 'orders':
        return [await this.orderStatus()]
      case 'human':
        return await this.handOver('O cliente pediu para falar com alguém.')
      default:
        if (overLimit) return [replies.busy(facts.menuUrl)]
        return [await this.welcome(false)]
    }
  }

  private async orderStatus() {
    const [latest] = await this.service.ordersOf(this.store, this.conversation.phone, 1)
    return orderStatus(latest ?? null, await this.facts(), Boolean(this.ai))
  }

  private async withAi(choice: AttendantModel, words: string): Promise<Reply[]> {
    const conversation = this.conversation
    let summary = false
    let sendMenu = false
    let quickReplies: string[] = []
    let handoff: string | null = null
    // Tools of one step run at the same time: the cart changes one after the other.
    let queue: Promise<unknown> = Promise.resolve()
    const serial = <T>(work: () => Promise<T>): Promise<T> => {
      const next = queue.then(work, work)
      queue = next.catch(() => undefined)
      return next
    }
    const view = async () => {
      if (conversation.cart.length === 0) return { linhas: [], total: 0 }
      const reviewed = await this.service.review(this.store, conversation.cart)
      return {
        linhas: reviewed.lines.map((line, index) => ({
          linha: index + 1,
          quantidade: line.quantity,
          nome: line.name,
          detalhes: line.details,
          total: line.total,
        })),
        total: reviewed.total,
      }
    }
    const session: AttendantSession = {
      menu: () => this.service.menuForModel(this.store),
      storeInfo: async () => {
        const facts = await this.facts()
        return {
          ...facts,
          formasDePagamento: this.service
            .payChoices(this.store)
            .map(
              (method) =>
                ({ pix: 'Pix (pelo link)', card: 'Cartão (pelo link)', counter: 'Na retirada' })[
                  method
                ]
            ),
        }
      },
      cart: () => serial(view),
      addToCart: (line) =>
        serial(async () => {
          const next = addLine(conversation.cart, line)
          // Refused before it goes in: unavailable, a missing pick, another store's id.
          await this.service.review(this.store, next)
          conversation.cart = next
          conversation.cartVersion += 1
          return await view()
        }),
      removeFromCart: (index, quantity) =>
        serial(async () => {
          conversation.cart = removeLine(conversation.cart, index, quantity)
          conversation.cartVersion += 1
          return await view()
        }),
      clearCart: () =>
        serial(async () => {
          conversation.cart = []
          conversation.cartVersion += 1
          return { linhas: [], total: 0 }
        }),
      showSummary: () =>
        serial(async () => {
          if (conversation.cart.length === 0) throw new AttendantToolError('O pedido está vazio.')
          const current = await view()
          summary = true
          return { enviado: true, total: current.total }
        }),
      myOrders: async () => {
        const orders = await this.service.ordersOf(this.store, conversation.phone)
        return orders.map((order) => ({
          numero: order.number,
          status: order.status,
          total: order.total,
          previsao: order.waitPhrase,
          aguardandoPagamento: order.awaitingPayment,
          link: order.url,
        }))
      },
      callPerson: async (reason) => {
        handoff = reason
        return { ok: true }
      },
      sendMenu: async () => {
        sendMenu = true
        if (await this.menuJustSent()) {
          return {
            enviado: true,
            observacao:
              'As fotos do cardápio já foram enviadas há pouco e estão logo acima na conversa: desta vez vai uma lista "Ver categorias", em que o cliente toca numa categoria e recebe os itens dela com os preços. Não diga que reenviou as fotos.',
          }
        }
        return { enviado: true, observacao: 'O cardápio chega logo antes da sua resposta.' }
      },
      suggestReplies: async (options) => {
        quickReplies = options
        return { ok: true }
      },
    }

    let said: string
    try {
      said = await this.service.aiTurn(
        this.store,
        conversation,
        choice,
        words,
        session,
        await this.facts()
      )
    } catch (error) {
      logger.error(
        {
          err: { name: (error as Error)?.name, message: (error as Error)?.message },
          storeId: this.store.id,
        },
        'WhatsApp attendant: model turn failed'
      )
      const facts = await this.facts()
      return [replies.failed(facts.menuUrl)]
    }

    const out: Reply[] = []
    if (handoff) {
      await this.service.handOver(conversation, handoff)
      out.push(said ? text(said) : replies.handoff(this.store.name))
      return out
    }
    // The menu's card first: the answer below it talks about it.
    if (sendMenu) out.push(...(await this.menu()))
    if (summary) {
      if (said) out.push(text(said))
      out.push(...(await this.summary()))
    } else if (said) {
      out.push(...withQuickReplies(said, quickReplies))
    }
    if (out.length === 0) out.push(await this.welcome(true))
    return out
  }

  /** The cart priced by the API with its buttons, or why it can't be ordered. */
  private async summary(): Promise<Reply[]> {
    if (this.conversation.cart.length === 0) return [replies.emptyCart()]
    try {
      const reviewed = await this.service.review(this.store, this.conversation.cart)
      return cartSummary(
        {
          lines: reviewed.lines,
          subtotal: reviewed.subtotal,
          promotionSavings: reviewed.promotionSavings,
          total: reviewed.total,
        },
        this.conversation.cartVersion
      )
    } catch (error) {
      if (error instanceof AppException || error instanceof CartError) return [text(error.message)]
      throw error
    }
  }

  private async handOver(reason: string): Promise<Reply[]> {
    await this.service.handOver(this.conversation, reason)
    return [replies.handoff(this.store.name)]
  }

  /** A tap on one of our buttons: handled by code, never by the model. */
  async button(button: Button): Promise<Reply[]> {
    const conversation = this.conversation
    const facts = await this.facts()
    switch (button.kind) {
      case 'menu':
        return await this.menu()
      case 'hours':
        return [hours(facts)]
      case 'orders':
        return [await this.orderStatus()]
      case 'human':
        return await this.handOver('O cliente pediu para falar com alguém.')
      case 'edit':
        if (button.version !== conversation.cartVersion) return [replies.staleButton()]
        return [replies.editCart(Boolean(this.ai), facts.menuUrl)]
      case 'cancel':
        if (button.version !== conversation.cartVersion) return [replies.staleButton()]
        conversation.cart = []
        conversation.cartVersion += 1
        this.service.remember(conversation, 'O cliente cancelou o pedido pelo botão.')
        return [replies.cartCleared()]
      case 'confirm': {
        if (button.version !== conversation.cartVersion) return [replies.staleButton()]
        if (conversation.cart.length === 0) return [replies.emptyCart()]
        const methods = this.service.payChoices(this.store)
        if (methods.length === 0) return [replies.closed(facts)]
        if (methods.length === 1) return await this.place(methods[0], button.version)
        return [payChoice(methods, button.version)]
      }
      case 'pay':
        return await this.place(button.method, button.version)
      case 'category': {
        const categories = await this.service.menuCategories(this.store)
        const category = categories.find((one) => one.id === button.id)
        // Gone or sold out since the list went: the menu as it is now.
        if (!category) return await this.menu()
        // The model reads what the customer saw ("quero 2 do segundo").
        const seen = category.items.map((item) => `${item.name} (${brl(item.price)})`).join('; ')
        this.service.remember(
          conversation,
          `O cliente abriu a categoria "${category.name}" pela lista e recebeu os itens: ${seen}`.slice(
            0,
            2000
          )
        )
        return [categoryItems(category, facts, await this.aiAnswers())]
      }
    }
  }

  /**
   * Places the cart of `version` (a second tap, or a redelivered message,
   * answers the same order: the Idempotency-Key is the version's).
   */
  private async place(method: PayChoice, version: number): Promise<Reply[]> {
    const conversation = this.conversation
    // The version just before an empty cart is a replay only when it became an
    // order (the cart was cancelled or emptied otherwise: the button is old).
    const again =
      version === conversation.cartVersion - 1 &&
      conversation.cart.length === 0 &&
      (await this.service.placedVersion(this.store, conversation, version))
    if (version !== conversation.cartVersion && !again) return [replies.staleButton()]
    if (!again && conversation.cart.length === 0) return [replies.emptyCart()]
    if (!this.service.payChoices(this.store).includes(method)) {
      return [text('Essa forma de pagamento não está disponível agora. Escolha outra, por favor.')]
    }
    try {
      const placed = await this.service.place(this.store, conversation, method, version)
      if (!again) {
        conversation.cart = []
        conversation.cartVersion += 1
        this.service.remember(
          conversation,
          `O cliente confirmou e o pedido #${placed.number} foi feito.`
        )
      }
      const order = await this.service.ordersOf(this.store, conversation.phone, 1)
      const facts: OrderFacts =
        order[0]?.number === placed.number
          ? order[0]
          : {
              number: placed.number,
              status: placed.status,
              total: placed.total,
              url: this.service.orderUrl(placed.publicToken),
              waitPhrase: placed.wait ? waitPhrase(placed.wait) : null,
              awaitingPayment:
                placed.status === OrderStatus.PENDING_PAYMENT && method !== 'counter',
            }
      return [orderPlaced(facts, method)]
    } catch (error) {
      if (error instanceof AppException) return [text(error.message)]
      throw error
    }
  }
}
