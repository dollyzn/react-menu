import { brl } from '#helpers/money'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import OrderStatus from '#enums/order_status'
import PaymentStatus from '#enums/payment_status'
import type Store from '#models/store'
import type WhatsAppAccount from '#models/whatsapp_account'
import type WhatsAppConversation from '#models/whatsapp_conversation'
import { waitPhrase } from '#kitchen/wait_estimate'
import { addLine, CartError, removeLine } from '#attendant/cart'
import { asksForPerson, type Button, type PayChoice, ruleIntent } from '#attendant/intents'
import {
  cartSummary,
  hours,
  categoryItems,
  categoryList,
  linkButton,
  menuCard,
  menuMessage,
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
import { AttendantToolError, type AttendantSession } from '#attendant/tools'
import { firstName } from '#attendant/inbound'
import type WhatsAppAttendantService from '#services/whatsapp_attendant_service'
import type { AttendantModel } from '#services/whatsapp_attendant_service'

/** The menu's pages went this recently: asked again, the categories go instead. */
const MENU_AGAIN_MINUTES = 10
/** AI turns of one phone per day. */
export const PHONE_DAILY_LIMIT = 40

/**
 * One turn of a conversation: the buttons and words of the pending
 * messages, answered in order. Changes go on the conversation, saved by the
 * service before the replies are sent.
 */
export default class WhatsAppAttendantTurn {
  constructor(
    private service: WhatsAppAttendantService,
    private account: WhatsAppAccount,
    private store: Store,
    private conversation: WhatsAppConversation,
    /** Nothing went to this customer in the last hours. */
    private firstContact: boolean
  ) {}

  /**
   * The confirmations of orders this turn placed: sent even when a person
   * took the conversation meanwhile (the order exists; the customer must know).
   */
  readonly placed: Reply[] = []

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
    const [latest] = await this.followedOrders(1)
    return orderStatus(latest ?? null, await this.facts(), Boolean(this.ai))
  }

  /**
   * The phone's latest orders. Asking how they are going (`follow`) follows
   * those in progress: their notices come here.
   */
  private async followedOrders(limit?: number, follow = true) {
    const followed = follow
      ? await this.service.followOrders(this.store, this.account, this.conversation)
      : null
    const orders = await this.service.ordersOf(
      this.store,
      this.conversation.phone,
      limit,
      this.conversation.waId
    )
    // "Pronto" comes here: the store sends it, and the order is followed from this chat
    // (now, or earlier: what is saved, not only this call).
    const readyOn = this.account.sendsNotices && this.account.noticeOn('ready')
    return orders.map((order) => ({
      ...order,
      following: Boolean(
        readyOn && order.id && (order.followedHere || followed?.ids.has(order.id))
      ),
    }))
  }

  private async withAi(choice: AttendantModel, words: string): Promise<Reply[]> {
    const conversation = this.conversation
    // An order asked about that gets no "pronto" here: its page ("Avisar quando ficar
    // pronto") goes with the answer.
    const page: { order: { number: number; url: string } | null } = { order: null }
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
      myOrders: async (follow, number) => {
        // More than the 3 of the status answer: the order they name may be older.
        const orders = await this.service.ordersOf(
          this.store,
          conversation.phone,
          10,
          conversation.waId
        )
        // The one they talk about: the number they named (today's or one still going
        // first: numbers start again every day), else the latest still going.
        const named = number ? orders.filter((order) => order.number === number) : []
        const asked = number
          ? (named.find((order) => order.today || inProgress(order.status)) ?? named[0])
          : orders.find((order) => inProgress(order.status))
        const followed = follow
          ? await this.service.followOrders(this.store, this.account, conversation, asked?.id)
          : null
        // "Pronto" comes here: the store sends it, and the order is followed from this chat
        // (now, or earlier while its window lasts).
        const readyOn = this.account.sendsNotices && this.account.noticeOn('ready')
        const following = (order: OrderFacts) =>
          Boolean(readyOn && order.id && (order.followedHere || followed?.ids.has(order.id)))
        // Asked to follow, in the kitchen, and still no notice coming here: why, and its
        // page as a button. This call is about `asked`: its button, or none (another order's
        // would not match the answer); a lookup only (follow false) leaves it.
        const noNotice =
          follow && asked && !following(asked) && inKitchen(asked.status) ? asked : null
        if (follow && asked) {
          page.order = noNotice ? { number: noNotice.number, url: noNotice.url } : null
        }
        const rows = orders.map((order) => ({
          numero: order.number,
          hoje: Boolean(order.today),
          // The order the answer is about.
          citado: order === asked,
          status: order.status,
          total: order.total,
          previsao: order.waitPhrase,
          aguardandoPagamento: order.awaitingPayment,
          avisaPeloWhatsApp: following(order),
          semAvisoPorque:
            order === noNotice
              ? readyOn
                ? 'esse pedido não recebe avisos por esta conversa'
                : 'a loja não envia o aviso de pronto pelo WhatsApp'
              : null,
          link: order.url,
        }))
        // A number not found (a typo, an old order): said, with the orders there are
        // (the one going may be what they meant), and those going still followed.
        if (number && !asked) {
          return {
            pedidos: rows,
            observacao: `Nenhum pedido #${number} deste número nos últimos dias.`,
          }
        }
        return rows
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
      // Read first: a failure after the pause would leave the customer unanswered for good.
      const facts = await this.facts()
      const { atOpening } = await this.service.handOver(conversation, handoff, facts)
      // Closed, what the team can do depends on the window: our words, not the model's.
      out.push(said && facts.isOpen ? text(said) : replies.handoff(facts, atOpening))
      if (page.order) out.push(orderPageButton(page.order))
      return out
    }
    // The menu's card first: the answer below it talks about it.
    if (sendMenu) out.push(...(await this.menu()))
    if (summary) {
      if (said) out.push(text(said))
      out.push(...(await this.summary()))
    } else if (said && page.order && quickReplies.length === 0 && said.length <= LINK_BODY_MAX) {
      // The answer and the order's button in one message.
      out.push(linkButton(said, 'Acompanhar pedido', page.order.url))
      page.order = null
    } else if (said) {
      out.push(...withQuickReplies(said, quickReplies))
    }
    // Otherwise on its own: the answer told the customer about it.
    if (page.order) out.push(orderPageButton(page.order))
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
    // Read first: a failure after the pause would leave the customer unanswered for good.
    const facts = await this.facts()
    const { atOpening } = await this.service.handOver(this.conversation, reason, facts)
    return [replies.handoff(facts, atOpening)]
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
        await this.service.settleCorrections(conversation)
        this.service.remember(conversation, 'O cliente cancelou o pedido pelo botão.')
        return [replies.cartCleared()]
      case 'confirm': {
        if (button.version !== conversation.cartVersion) {
          // Tapped again after it placed the order (one way to pay): that order again.
          // `place` answers it as it was placed, whichever method is passed.
          const placedWith =
            button.version === conversation.cartVersion - 1 && conversation.cart.length === 0
              ? await this.service.placedMethod(this.store, conversation, button.version)
              : null
          if (placedWith) return await this.place(placedWith, button.version)
          return [replies.staleButton()]
        }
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
  private async place(tapped: PayChoice, version: number): Promise<Reply[]> {
    const conversation = this.conversation
    // The version just before an empty cart is a replay only when it became an
    // order (the cart was cancelled or emptied otherwise: the button is old).
    const placedWith =
      version === conversation.cartVersion - 1 && conversation.cart.length === 0
        ? await this.service.placedMethod(this.store, conversation, version)
        : null
    const again = placedWith !== null
    if (version !== conversation.cartVersion && !again) return [replies.staleButton()]
    if (!again && conversation.cart.length === 0) return [replies.emptyCart()]
    // A second tap answers the order as it was placed, whichever button it was.
    const method = placedWith ?? tapped
    if (!again && !this.service.payChoices(this.store).includes(method)) {
      return [replies.payMethodUnavailable()]
    }
    try {
      const placed = await this.service.place(this.store, conversation, method, version)
      if (!again) {
        await this.service.settleCorrections(conversation)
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
              paid: placed.paymentStatus === PaymentStatus.PAID,
            }
      const confirmation = orderPlaced(facts, method)
      this.placed.push(confirmation)
      return [confirmation]
    } catch (error) {
      if (error instanceof AppException) return [text(error.message)]
      throw error
    }
  }
}

/** What a message with a link button holds (Meta's limit for its body). */
const LINK_BODY_MAX = 1024

/** The order's page, where the customer asks for "Avisar quando ficar pronto". */
function orderPageButton(order: { number: number; url: string }) {
  return linkButton(
    `Pedido #${order.number}: na página dele, toque em "Avisar quando ficar pronto".`,
    'Acompanhar pedido',
    order.url
  )
}

/** Not finished: paying, in the kitchen or waiting at the counter. */
function inProgress(status: string) {
  return (
    status === OrderStatus.PENDING_PAYMENT ||
    status === OrderStatus.RECEIVED ||
    status === OrderStatus.PREPARING ||
    status === OrderStatus.READY
  )
}

/** Still in the kitchen: the "pronto" notice is ahead of it. */
function inKitchen(status: string) {
  return status === OrderStatus.RECEIVED || status === OrderStatus.PREPARING
}
