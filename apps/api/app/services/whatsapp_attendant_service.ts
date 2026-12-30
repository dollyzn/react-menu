import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { generateText, type LanguageModel, type ModelMessage, stepCountIs } from 'ai'
import { DateTime } from 'luxon'
import OrderStatus from '#enums/order_status'
import PaymentMethod from '#enums/payment_method'
import PaymentStatus from '#enums/payment_status'
import StoreRole from '#enums/store_role'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { windowOpen } from '#whatsapp/notices'
import { phoneFromWaId, phoneVariants } from '#helpers/phone'
import { changedInbound, inboundPreview, looksAutomatic, type MessageChange } from '#attendant/echo'
import Store from '#models/store'
import WhatsAppAccount from '#models/whatsapp_account'
import WhatsAppConversation, { ConversationState } from '#models/whatsapp_conversation'
import WhatsAppInboundMessage, { InboundStatus } from '#models/whatsapp_inbound_message'
import { MessageKind, MessageStatus, type TextContent } from '#models/whatsapp_message'
import CustomerRepository from '#repositories/customer_repository'
import OrderRepository from '#repositories/order_repository'
import WhatsAppBotUsageRepository from '#repositories/whatsapp_bot_usage_repository'
import WhatsAppConversationRepository from '#repositories/whatsapp_conversation_repository'
import NotificationService from '#services/notification_service'
import OrderService from '#services/order_service'
import PaymentService from '#services/payment_service'
import PublicMenuService from '#services/public_menu_service'
import PublicOrderService from '#services/public_order_service'
import WaitTimeService from '#services/wait_time_service'
import WhatsAppMenuImageService from '#services/whatsapp_menu_image_service'
import WhatsAppMediaService from '#services/whatsapp_media_service'
import WhatsAppMessageService from '#services/whatsapp_message_service'
import WhatsAppAttendantTurn, { PHONE_DAILY_LIMIT } from '#services/whatsapp_attendant_turn'
import { broadcastOrderTracking, broadcastStoreEvent } from '#helpers/realtime'
import env from '#start/env'
import type { AssistantModelChoice } from '@react-menu/contracts'
import { waitPhrase } from '#kitchen/wait_estimate'
import AssistantModels, { FAKE_MODEL } from '#assistant/models'
import { tokensOf } from '#assistant/messages'
import { type CartLine, orderLines, unitsIn } from '#attendant/cart'
import { fakeAttendantModel } from '#attendant/fake_model'
import { trimHistory } from '#attendant/history'
import { parseButton, type PayChoice } from '#attendant/intents'
import { ATTENDANT_PROMPT, turnContext } from '#attendant/prompt'
import {
  type MenuCategory,
  type OrderFacts,
  type Reply,
  replies,
  type StoreFacts,
} from '#attendant/replies'
import { attendantTools, type AttendantSession } from '#attendant/tools'
import { HUMAN_HOURS, handOverUntil, takeOverUntil } from '#attendant/handoff'
import Transcriber from '#attendant/transcriber'
import { customerName, inboundOf, isSilent, replyPreview, storeStatus } from '#attendant/inbound'
import { quietFor, turnWait } from '#attendant/turn_timing'
import WhatsAppClient, { MediaTooLargeError } from '#whatsapp/client'
import {
  applyCustomerChange,
  changeTime,
  corrections,
  CUSTOMER_CHANGE_SECONDS,
  dropCorrections,
  keepPendingChange,
  noteCorrection,
  pendingChange,
  settleUpTo,
} from '#whatsapp/phone_changes'
import type { InboundMessage } from '#whatsapp/webhook'

/** How long a turn may hold its conversation (a crashed one frees it after this). */
const BUSY_SECONDS = 240
/** A person who takes over (or is called) has the conversation this long. */
export { HUMAN_HOURS }
/** A conversation quiet this long starts over (cart and AI history). */
const FRESH_AFTER_HOURS = 12
const DEFAULT_DAILY_LIMIT = 300
/** Rounds of one turn: messages that came while it answered. */
const MAX_ROUNDS = 5
/** Answers started over because the customer edited or deleted a message meanwhile. */
const MAX_REDOS = 2
/** Model calls per turn. */
const MAX_STEPS = 8

/** The conversation's lease; `lost` once another turn took it over (this one ran past it). */
type Lease = { until: Date; lost?: boolean }

/** The model of the attendant's turns ("fake:…" in development, without a choice). */
export type AttendantModel = {
  id: string
  model: LanguageModel
  choice: AssistantModelChoice | null
}

/** The Idempotency-Key of the order placed from a cart version. */
const orderKey = (conversation: WhatsAppConversation, version: number) =>
  `whatsapp:${conversation.id}:${version}`

/** The start of the business day, for the daily limits. */
const startOfToday = () => DateTime.now().setZone(BUSINESS_TIMEZONE).startOf('day')

/** After the commit: the conversation's screens read it again (a hint, ADR 0030). */
function changedConversation(conversation: Pick<WhatsAppConversation, 'id' | 'storeId'>) {
  broadcastStoreEvent({
    type: 'conversation.changed',
    storeId: conversation.storeId,
    conversationId: conversation.id,
  })
}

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
    private media: WhatsAppMediaService,
    private conversations: WhatsAppConversationRepository,
    private usage: WhatsAppBotUsageRepository
  ) {}

  /** Corrections the AI read in this turn: dropped once its history is saved. */
  #corrected = new WeakMap<WhatsAppConversation, number>()
  /** The button the turn is answering: an order or a cancellation settles what came up to it. */
  #tapped = new WeakMap<WhatsAppConversation, number>()

  // ─── Inbound ────────────────────────────────────────────────────────────

  /**
   * A message answered elsewhere (the order notices' "Quero acompanhar meu
   * pedido"): kept in the conversation only while a person has it, so the
   * team talking to the customer sees it; no turn runs.
   */
  async receiveAnswered(
    account: WhatsAppAccount,
    message: InboundMessage,
    profileName?: string | null
  ) {
    if (!account.attendantEnabled || !message.from) return
    const phone = phoneFromWaId(message.from)
    if (!phone) return
    const conversation = await this.conversations.findByPhoneInStore(account.storeId, phone)
    if (!conversation?.humanNow()) return
    await this.receive(account, message, profileName, { answered: true })
  }

  /**
   * The customer edited or deleted a message of theirs on WhatsApp: it
   * changes where it is (`applyCustomerChange`), never a new message nor an
   * answer. One that isn't here yet is changed when it comes (`receive`).
   */
  async changedByCustomer(account: WhatsAppAccount, change: MessageChange, timestamp: string) {
    if (!account.attendantEnabled || !account.isUsable) return
    const at = Number(timestamp) || Math.floor(Date.now() / 1000)
    await this.#applyChange(account.storeId, change.original, () =>
      keepPendingChange(account.storeId, change, at, CUSTOMER_CHANGE_SECONDS)
    )
  }

  /** Under the wamid's lock: a message and its change handled at once never miss each other. */
  async #applyChange(storeId: string, wamid: string, keep?: () => Promise<void>) {
    const conversationId = await db.transaction(async (trx) => {
      await this.conversations.lockWamidInStore(trx, storeId, wamid)
      await keep?.()
      return await applyCustomerChange(trx, this.conversations, storeId, wamid)
    })
    if (conversationId) changedConversation({ storeId, id: conversationId })
    // Deleted before any turn read it: its audio or photo is kept for the team
    // (also when Meta delivers the deletion again; deduplicated).
    const row = await this.conversations.inboundByWamidInStore(storeId, wamid)
    if (row?.deletedAt && row.status === InboundStatus.IGNORED) await this.#keepLater([row])
  }

  /**
   * A customer's message from the webhook (after the history sign-in had
   * its look). Saved once per wamid; the turn runs a few seconds later.
   * Returns the conversation to run, or null (off, duplicate, a person has it).
   */
  async receive(
    account: WhatsAppAccount,
    message: InboundMessage,
    profileName?: string | null,
    /** Answered elsewhere: kept for the team, never a turn (even if the pause just ended). */
    { answered = false } = {}
  ) {
    if (!account.attendantEnabled || !account.isUsable || !message.from) return null
    // Reactions (and their removal) and system notices aren't the customer talking.
    if (isSilent(message.type, message.unsupported?.type)) return null
    const phone = phoneFromWaId(message.from)
    if (!phone) return null
    const inbound = inboundOf(message)
    if (inbound.type === 'other') {
      // The customer is told we don't read it: what it was, to follow in Grafana.
      logger.info(
        { storeId: account.storeId, type: message.type, unsupported: message.unsupported?.type },
        'WhatsApp message the attendant does not read'
      )
    }
    const at = DateTime.fromSeconds(Number(message.timestamp) || Date.now() / 1000)

    const storeId = account.storeId
    // Edited or deleted before it got here, or delivered again after that:
    // the inbox never shows the words it had.
    const early = await pendingChange(storeId, message.id)
    const shown = { ...inbound, editedAt: null, deletedAt: null }
    const conversation = await this.#upsertConversation(storeId, phone, message.from, {
      at,
      profileName: profileName?.trim().slice(0, 120) || null,
      lastText: inboundPreview({
        ...shown,
        ...(early && changedInbound(shown, early.change, changeTime(early))),
      }),
    })

    const id = await this.conversations.insertInboundInStore(storeId, {
      conversationId: conversation.id,
      wamid: message.id,
      type: inbound.type,
      text: inbound.text,
      buttonId: inbound.buttonId,
      mediaId: inbound.mediaId,
      replyToWamid: message.context?.id?.slice(0, 255) ?? null,
      status: answered || conversation.humanNow() ? InboundStatus.IGNORED : InboundStatus.PENDING,
      sentAt: at,
    })
    if (id) {
      // Writing to a person: waiting from their first message nobody answered
      // (not one answered elsewhere, nor one older than the team's answer).
      if (!answered && conversation.humanNow()) {
        await this.conversations.waitingFromInStore(storeId, conversation.id, at)
      }
      // A new message (not Meta delivering one again): unread from now, our clock.
      await this.conversations.receivedInStore(storeId, conversation.id)
      changedConversation(conversation)
    }
    // Read again: a change that came while this was being saved.
    if (await pendingChange(storeId, message.id)) await this.#applyChange(storeId, message.id)
    if (answered) return null
    if (conversation.humanNow()) {
      // No turn will read it: its audio or photo is kept (and heard) for the team.
      // Also when Meta delivers it again (the first dispatch may have failed; deduplicated).
      if (inbound.mediaId) {
        const earlier = id
          ? null
          : await this.conversations.inboundByWamidInStore(storeId, message.id)
        const kept = id ?? earlier?.id
        if (kept) {
          const { default: SaveWhatsAppMedia } = await import('#jobs/save_whatsapp_media')
          await SaveWhatsAppMedia.forMessage(storeId, kept)
        }
      }
      return null
    }
    // Meta delivered it again: run the turn only if it was never answered
    // (the dispatch failed after the insert, and the webhook answered 500).
    if (
      !id &&
      !(await this.conversations.inboundByWamidInStore(storeId, message.id, { pending: true }))
    ) {
      return null
    }

    const { default: RunAttendantTurn } = await import('#jobs/run_attendant_turn')
    await RunAttendantTurn.afterMessage(storeId, conversation.id, quietFor(inbound.type))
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
    await this.conversations.ensureInStore(storeId, {
      phone,
      waId,
      profileName: input.profileName,
      at: input.at,
    })

    return await db.transaction(async (trx) => {
      const conversation = await this.conversations.lockByPhoneInStore(trx, storeId, phone)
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
      // The phone's echo got here before this message (a delivery Meta
      // retried), so the app's greeting to it read as a person taking over:
      // the pause goes back to what it was before those echoes.
      if (conversation.humanNow(now) && input.at > conversation.lastInboundAt) {
        const answers = await this.conversations.phoneRepliesSinceInStore(
          trx,
          storeId,
          conversation.id,
          input.at.minus({ milliseconds: 1 })
        )
        const before = answers.find((row) => row.content.type === 'text' && row.content.pauseBefore)
          ?.content as TextContent | undefined
        // Only while the pause is still the one those echoes set (nobody paused it since).
        const setBy = answers.filter(
          (row) => row.content.type === 'text' && row.content.pauseBefore
        )
        const theirs = setBy.at(-1)?.sentAt?.plus({ hours: HUMAN_HOURS })
        if (
          before?.pauseBefore &&
          theirs &&
          conversation.humanUntil?.toMillis() === theirs.toMillis() &&
          answers.every((row) => row.sentAt && looksAutomatic(row.sentAt, input.at))
        ) {
          const pause = before.pauseBefore
          conversation.state = pause.state
          conversation.humanUntil = pause.humanUntil ? DateTime.fromISO(pause.humanUntil) : null
          conversation.handoffReason = pause.handoffReason
        }
      }
      if (input.at > conversation.lastInboundAt) conversation.lastInboundAt = input.at
      // With the bot, nobody waits (a pause that ran out leaves nothing behind);
      // with a person, `receive` decides once the message is known to be new.
      if (!conversation.humanNow(now)) conversation.waitingSince = null
      conversation.waId = waId
      if (input.profileName) conversation.profileName = input.profileName
      if (input.lastText) {
        conversation.lastText = input.lastText
        conversation.lastFrom = 'customer'
        conversation.lastAuthorId = null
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
    storeId: string,
    conversationId: string,
    options: { quiet?: boolean } = {}
  ): Promise<'done' | 'busy' | { wait: number }> {
    const lease = await this.#claim(storeId, conversationId)
    if (!lease) return 'busy'
    try {
      // Messages that arrive while a turn runs are answered by the next round.
      let redone = 0
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const pending = await this.conversations.pendingInStore(storeId, conversationId)
        if (pending.length === 0 || lease.lost) break
        if (options.quiet) {
          const seconds = turnWait(
            pending.map((row) => ({ type: row.type, at: row.createdAt.toJSDate() })),
            new Date()
          )
          if (seconds > 0) return { wait: seconds }
        }
        // The last round never starts over: nobody would answer it.
        const mayRedo = redone < MAX_REDOS && round < MAX_ROUNDS - 1
        if (await this.#answer(storeId, conversationId, pending, lease, mayRedo)) redone++
      }
    } finally {
      await this.conversations.releaseInStore(storeId, conversationId, lease.until)
    }
    return 'done'
  }

  /** One round; true when nothing went and it must start over (a message changed meanwhile). */
  async #answer(
    storeId: string,
    conversationId: string,
    pending: WhatsAppInboundMessage[],
    lease: Lease,
    /** Whether a message edited or deleted meanwhile may start the answer over. */
    mayRedo: boolean
  ): Promise<boolean> {
    const conversation = await this.conversations.findInStore(storeId, conversationId)
    const account = await WhatsAppAccount.findBy('storeId', storeId)
    const ids = pending.map((row) => row.id)
    const markAll = (status: InboundStatus, trx?: TransactionClientContract) =>
      this.conversations.markInboundInStore(storeId, ids, status, trx)

    if (
      !account?.attendantEnabled ||
      !account.isUsable ||
      conversation.humanNow() ||
      !conversation.windowOpen()
    ) {
      await markAll(InboundStatus.IGNORED)
      await this.#keepLater(pending)
      return false
    }
    const store = await Store.findOrFail(storeId)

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

    const turn = new WhatsAppAttendantTurn(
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
          this.#tapped.set(conversation, row.id)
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
      await this.#extend(storeId, conversationId, lease)
    }
    await flush()

    // Ran past its lease: the turn that took it over answers these messages.
    if (!(await this.#extend(storeId, conversationId, lease))) {
      logger.warn(
        { conversationId },
        'WhatsApp attendant: a turn lost its lease; its answer is dropped'
      )
      return false
    }
    // A person took the conversation while the turn ran (answered from the
    // panel, or paused it): the bot keeps quiet.
    // (Not this turn's own hand-over: its notice still goes.)
    const now = await this.conversations.findInStore(storeId, conversationId)
    const tookOver = now.humanNow() && !conversation.humanNow()
    // Only an order placed meanwhile is still confirmed; the person answers the rest.
    const sending = tookOver ? turn.placed : out
    if (tookOver) {
      // The cart and the AI's memory are saved; the inbox's preview stays the person's.
      conversation.lastText = now.lastText
      conversation.lastFrom = now.lastFrom
      conversation.lastAuthorId = now.lastAuthorId
      conversation.lastMessageAt = now.lastMessageAt
    }

    // Only words so far: no order placed, nobody called.
    const redo = mayRedo && turn.placed.length === 0 && !now.humanNow() && !conversation.humanNow()
    // Handled before sending: a turn run again never answers twice (the
    // replies' dedup keys also come from these messages).
    const saved = await db.transaction(async (trx) => {
      // The customer's edits and deletions take this lock too: before it
      // they are seen here, after it they find these answered.
      await this.conversations.lockInStore(trx, storeId, conversationId)
      const current = await this.conversations.inboundNowInStore(trx, storeId, ids)
      const edited = pending.filter((row) => {
        const as = current.find((one) => one.id === row.id)
        return as && (as.deletedAt !== null || (as.text ?? '') !== (row.text ?? ''))
      })
      // Still pending: the next round answers what they say now.
      if (edited.length > 0 && redo) return false

      // Answered as they were: the AI hears of it with the customer's next words.
      if (conversation.aiMessages.length > 0) {
        for (const row of edited) {
          const { text, deletedAt } = current.find((one) => one.id === row.id)!
          await noteCorrection(conversation.id, row, { text, deleted: deletedAt !== null })
        }
      }
      // Read by the bot, even when a person took over and answers them.
      await markAll(InboundStatus.HANDLED, trx)
      if (sending.length) this.noteReply(conversation, sending.at(-1)!, 'bot')
      await conversation.useTransaction(trx).save()
      return true
    })
    if (!saved) return true
    const key = pending.at(-1)!.wamid
    for (const [index, reply] of sending.entries()) {
      await this.messages.sendNow({
        storeId: store.id,
        conversationId: conversation.id,
        kind: MessageKind.CHAT_REPLY,
        // A confirmation sent after a take-over keeps its own key: never one of the turn's.
        dedupKey: tookOver ? `chat:${key}:placed:${index}` : `chat:${key}:${index}`,
        to: conversation.waId,
        content: reply,
      })
    }
    changedConversation(conversation)
    // After the replies: at worst the AI is told of a correction twice.
    const read = this.#corrected.get(conversation)
    if (read) {
      try {
        await dropCorrections(conversation.id, read)
      } catch (error) {
        logger.warn({ err: error, storeId }, 'WhatsApp attendant: corrections read not dropped')
      }
    }
    return false
  }

  /** The inbox's preview: the latest message out and who wrote it. */
  noteReply(
    conversation: WhatsAppConversation,
    reply: Reply,
    from: 'bot' | 'staff',
    authorId: string | null = null
  ) {
    conversation.lastText = replyPreview(reply).slice(0, 300) || conversation.lastText
    conversation.lastFrom = from
    conversation.lastAuthorId = from === 'staff' ? authorId : null
    conversation.lastMessageAt = DateTime.now()
  }

  /** Nothing went to this customer in the last hours: the welcome brings the menu. */
  async #firstContact(conversation: WhatsAppConversation) {
    return !(await this.conversations.repliedSinceInStore(
      conversation.storeId,
      conversation.id,
      DateTime.now().minus({ hours: FRESH_AFTER_HOURS })
    ))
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
    const last = await this.conversations.lastMenuSinceInStore(
      conversation.storeId,
      conversation.id,
      DateTime.now().minus({ hours: 24 })
    )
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
    return await this.conversations.menuSentSinceInStore(
      conversation.storeId,
      conversation.id,
      since
    )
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
    // Found too long before (a turn run again): the same answer.
    if (row.mediaProblem === 'too_large') return replies.audioTooLong()
    // Paid per audio: past the day's limits it is kept for the team, not heard
    // ('' already when the answer starts over: the same answer).
    if (!row.text && (await this.#audioLimitReached(store.id, conversation.id))) {
      if (row.text === null) {
        await this.#keep(row)
        row.text = ''
        await row.save()
      }
      return replies.audioLimit()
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
    await this.usage.startInStore(store.id, {
      conversationId,
      kind: 'transcription',
      model: heard.model,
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
    const store = await Store.findOrFail(row.storeId)
    // Paid per audio: the same daily limits as the bot's turns.
    if (await this.#audioLimitReached(store.id, row.conversationId)) {
      row.text = ''
      await row.save()
      return
    }
    const heard = await this.#hear(store, row.conversationId, row)
    if (!heard) return
    // The preview reads it, unless something newer came since (one conditional update).
    await this.conversations.previewHeardInStore(
      store.id,
      row.conversationId,
      `🎤 ${heard}`.slice(0, 300)
    )
  }

  /** A customer's media changed (kept, heard or given up): the panels read the conversation again. */
  async mediaChanged(row: WhatsAppInboundMessage) {
    changedConversation(await this.conversations.findInStore(row.storeId, row.conversationId))
  }

  /** The day's audios are used up, the store's or this phone's (each one is paid). */
  async #audioLimitReached(storeId: string, conversationId: string) {
    const used = await this.transcriptionsToday(storeId, conversationId)
    return used.store >= this.dailyLimit() || used.phone >= PHONE_DAILY_LIMIT
  }

  /** Audios heard today: the store's and the phone's. */
  async transcriptionsToday(storeId: string, conversationId: string) {
    return await this.usage.countSinceInStore(
      storeId,
      conversationId,
      'transcription',
      startOfToday()
    )
  }

  /** Media that no turn reads (a person took over, or it failed in the turn): the job keeps it. */
  async #keepLater(rows: WhatsAppInboundMessage[]) {
    const { default: SaveWhatsAppMedia } = await import('#jobs/save_whatsapp_media')
    for (const row of rows) {
      if (row.mediaId && !row.mediaProblem) await SaveWhatsAppMedia.forMessage(row.storeId, row.id)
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
      opensAtIso: store.opensAt,
      openingHours: store.scheduleEnabled ? store.openingHours : null,
      address: store.address,
      menuUrl: this.menuUrl(store),
      waitMinutes: estimate.minutes,
    }
  }

  /** The phone's latest orders in the store, newest first. */
  async ordersOf(
    store: Store,
    phone: string,
    limit = 3,
    waId: string | null = null
  ): Promise<OrderFacts[]> {
    const today = DateTime.now().setZone(BUSINESS_TIMEZONE).toISODate()
    const orders = await this.orderRepo.findByCustomersInStore(
      store.id,
      this.customers.idsByPhoneInStore(store.id, phone),
      limit
    )
    const facts: OrderFacts[] = []
    for (const order of orders) {
      const estimate = await this.waits.forOrder(order, store)
      facts.push({
        id: order.id,
        number: order.number,
        status: order.status,
        total: order.total,
        url: this.orderUrl(order.publicToken),
        waitPhrase: estimate ? waitPhrase(estimate) : null,
        awaitingPayment:
          order.status === OrderStatus.PENDING_PAYMENT &&
          order.paymentMethod !== PaymentMethod.COUNTER,
        paid: order.paymentStatus === PaymentStatus.PAID,
        // Followed from this chat, while its notices still go (the window it opened).
        followedHere: Boolean(
          waId && order.whatsappWaId === waId && windowOpen(order.whatsappFollowedAt)
        ),
        today: order.businessDate.toISODate() === today,
      })
    }
    return facts
  }

  /**
   * A customer asking about their order ("cadê meu pedido", the "Meu pedido"
   * button, the AI's meus_pedidos) follows their orders in progress, as
   * "Quero acompanhar meu pedido" does (ADR 0025): the next notices (pronto,
   * retirado) go to this chat while the window their message opened lasts.
   * The ids of the orders followed (none when the store sends no notices) and
   * whether the ready notice is one of them.
   */
  async followOrders(
    store: Store,
    account: WhatsAppAccount,
    conversation: WhatsAppConversation,
    /** The order the customer named, followed too (even past the latest few). */
    named: string | null = null
  ) {
    if (!account.sendsNotices) return { ids: new Set<string>(), readyNotice: false }
    const followed = await this.orderRepo.followInStore(
      store.id,
      phoneVariants(conversation.phone),
      { at: conversation.lastInboundAt, waId: conversation.waId },
      named
    )
    for (const order of followed) {
      // The tracking page shows it followed (rule 4: a hint, after the write).
      broadcastOrderTracking(order.publicToken, {
        type: 'order.updated',
        status: order.status,
        paymentStatus: order.paymentStatus,
      })
    }
    return {
      ids: new Set(followed.map((order) => order.id)),
      /** "Pronto" is one of the notices sent: the answer may promise it. */
      readyNotice: account.noticeOn('ready'),
    }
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
      },
      orderKey(conversation, version),
      // The customer is talking to the store on WhatsApp: the notices go there.
      { whatsappFollowing: conversation.waId }
    )
    return placed
  }

  /** How the cart of `version` is paid when it became an order, else null. */
  async placedMethod(store: Store, conversation: WhatsAppConversation, version: number) {
    const placed = await this.orderRepo.placedByKeyInStore(
      store.id,
      orderKey(conversation, version)
    )
    if (!placed) return null
    // Paid another way since (the card machine at pickup): not a pay button's
    // choice; its answer says it was paid (`OrderFacts.paid`).
    const method = placed.paymentMethod
    return method === 'pix' || method === 'card' ? method : 'counter'
  }

  // ─── Hand-over ──────────────────────────────────────────────────────────

  /**
   * The bot steps aside for a person and tells the front of house. With the
   * store closed and opening inside the customer's window, the person has it
   * from the opening (`handOverUntil`); `atOpening` says the reply may promise
   * someone then.
   */
  async handOver(conversation: WhatsAppConversation, reason: string, facts: StoreFacts) {
    const { until, atOpening } = handOverUntil({
      now: DateTime.now(),
      lastInboundAt: conversation.lastInboundAt,
      isOpen: facts.isOpen,
      opensAt: facts.opensAtIso ? DateTime.fromISO(facts.opensAtIso) : null,
    })
    // The customer waits from the message that asked (or earlier, already
    // waiting). Read again: a person may have answered while the turn ran.
    const now = await this.conversations.findInStore(conversation.storeId, conversation.id)
    if (now.humanNow()) {
      conversation.state = now.state
      conversation.humanUntil = now.humanUntil
      conversation.waitingSince = now.waitingSince
    } else {
      conversation.waitingSince = conversation.lastInboundAt
    }
    conversation.state = ConversationState.HUMAN
    conversation.humanUntil = takeOverUntil(
      DateTime.now(),
      conversation.humanNow() ? conversation.humanUntil : null
    )
    if (until > conversation.humanUntil) conversation.humanUntil = until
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
    return { atOpening }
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
    return await this.usage.countSinceInStore(storeId, conversationId, 'chat', startOfToday())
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
    // Messages of theirs they edited or deleted since the last answer.
    const read = this.#corrected.get(conversation) ?? 0
    const waiting = await corrections(conversation.id, read)
    // A conversation that started over: its messages are gone, their corrections too.
    const notes = conversation.aiMessages.length > 0 ? waiting : []
    const user: ModelMessage = {
      role: 'user',
      content: `${turnContext({
        storeName: store.name,
        customerName: conversation.profileName,
        storeStatus: storeStatus(facts),
        cartUnits: unitsIn(conversation.cart),
      })}\n\n${[...notes, words].join('\n')}`,
    }
    const usage = await this.usage.startInStore(store.id, {
      conversationId: conversation.id,
      kind: 'chat',
      model: choice.id,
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
    this.#corrected.set(conversation, read + waiting.length)
    return result.text.trim()
  }

  /**
   * The cart became an order or was cancelled: what the customer corrected
   * before that is settled, and told later would read as a new request; so
   * would a message from before it changed only now (`settleUpTo`). Best
   * effort: the order is placed, its confirmation must go.
   */
  async settleCorrections(conversation: WhatsAppConversation) {
    try {
      const tapped = this.#tapped.get(conversation)
      if (tapped) await settleUpTo(conversation.id, tapped)
      const waiting = await corrections(conversation.id)
      this.#corrected.set(conversation, waiting.length)
    } catch (error) {
      logger.warn(
        { err: error, storeId: conversation.storeId },
        'WhatsApp attendant: corrections not settled'
      )
    }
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

  async #claim(storeId: string, id: string): Promise<Lease | null> {
    const until = DateTime.now().plus({ seconds: BUSY_SECONDS }).toJSDate()
    return (await this.conversations.claimInStore(storeId, id, until)) ? { until } : null
  }

  /** Holds the lease a while longer; false when another turn took it meanwhile. */
  async #extend(storeId: string, id: string, lease: Lease) {
    if (lease.lost) return false
    const until = DateTime.now().plus({ seconds: BUSY_SECONDS }).toJSDate()
    if (!(await this.conversations.extendInStore(storeId, id, lease.until, until))) {
      lease.lost = true
      return false
    }
    lease.until = until
    return true
  }
}
