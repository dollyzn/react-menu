import type { OpeningInterval } from '#helpers/opening_hours'
import type { InteractiveContent, MediaContent } from '#models/whatsapp_message'
import { brl } from '#helpers/money'
import { buttonId, type PayChoice } from '#attendant/intents'

/**
 * What the attendant sends (ADR 0030), pure: texts and Graph's
 * `interactive` objects. Limits are Meta's: a reply button's title has up to
 * 20 characters, a link button's too, an interactive body up to 1024.
 * Unit-tested in `tests/unit/whatsapp_attendant_rules.spec.ts`.
 */

export type Reply = { type: 'text'; body: string } | InteractiveContent | MediaContent

const BODY_MAX = 1024
const TEXT_MAX = 4096

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

export const text = (body: string): Reply => ({ type: 'text', body: cut(body, TEXT_MAX) })

/** The menu's picture on top of an interactive message (a media id uploaded to Meta). */
const imageHeader = (mediaId: string | null | undefined) =>
  mediaId ? { header: { type: 'image', image: { id: mediaId } } } : {}

/** Up to three reply buttons under a text (and the menu's picture on top, when given). */
export function buttons(
  body: string,
  choices: { id: string; title: string }[],
  options: { imageId?: string | null } = {}
): Reply {
  return {
    type: 'interactive',
    interactive: {
      type: 'button',
      ...imageHeader(options.imageId),
      body: { text: cut(body, BODY_MAX) },
      action: {
        buttons: choices.slice(0, 3).map((choice) => ({
          type: 'reply',
          reply: { id: choice.id, title: cut(choice.title, 20) },
        })),
      },
    },
  }
}

/** A text with one link button (and the menu's picture on top, when given). */
export function linkButton(
  body: string,
  label: string,
  url: string,
  options: { imageId?: string | null } = {}
): InteractiveContent {
  return {
    type: 'interactive',
    interactive: {
      type: 'cta_url',
      ...imageHeader(options.imageId),
      body: { text: cut(body, BODY_MAX) },
      action: { name: 'cta_url', parameters: { display_text: cut(label, 20), url } },
    },
  }
}

/** A list's rows: up to 10, a title of 24 characters and a description of 72 (Meta's limits). */
export const LIST_ROWS_MAX = 10

export type ListRow = { id: string; title: string; description?: string | null }

/**
 * A text with one button that opens a list of up to 10 choices (`label`,
 * up to 20 characters); the tap comes back as a `list_reply` with the row's
 * id and title.
 */
export function list(body: string, label: string, rows: ListRow[]): InteractiveContent {
  return {
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: cut(body, BODY_MAX) },
      action: {
        button: cut(label, 20),
        sections: [
          {
            rows: rows.slice(0, LIST_ROWS_MAX).map((row) => ({
              id: row.id,
              title: cut(row.title, 24),
              ...(row.description && { description: cut(row.description, 72) }),
            })),
          },
        ],
      },
    },
  }
}

/**
 * The AI's answer with the quick replies it suggested: up to three as
 * buttons, more (up to 10) in a list; the customer's tap comes back as
 * their words. A long answer goes as a text, and the replies under a
 * short line.
 */
export function withQuickReplies(body: string, options: string[]): Reply[] {
  const titles = [...new Set(options.map((option) => option.trim()).filter(Boolean))].slice(
    0,
    LIST_ROWS_MAX
  )
  if (titles.length === 0) return [text(body)]
  const choices = titles.map((title, index) => ({ id: buttonId.say(index), title }))
  const short = body.length <= BODY_MAX
  const ask = (words: string) =>
    choices.length > 3 ? list(words, 'Ver opções', choices) : buttons(words, choices)
  if (short) return [ask(body)]
  return [text(body), ask('Como prefere seguir?')]
}

export type StoreFacts = {
  name: string
  isOpen: boolean
  /** "hoje às 18:00", "sábado às 10:00"; null when unknown. */
  closesAt: string | null
  opensAt: string | null
  /** The opening as an ISO time (`opensAt` is its words), for the hand-over's pause. */
  opensAtIso?: string | null
  openingHours: OpeningInterval[] | null
  address: string | null
  menuUrl: string
  /** Minutes a new order takes now. */
  waitMinutes: number
}

const DAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']

/** "Segunda: 10:00–18:00" per day, days without hours as "fechado". */
export function hoursLines(intervals: OpeningInterval[]) {
  return DAYS.map((label, day) => {
    const spans = intervals
      .filter((interval) => interval.day === day)
      .sort((a, b) => a.opens.localeCompare(b.opens))
      .map((interval) => `${interval.opens}–${interval.closes}`)
    return `${label}: ${spans.length ? spans.join(', ') : 'fechado'}`
  })
}

/** "🟢 Abertos agora, até hoje às 18:00." / "🔴 Fechados agora. Abrimos sábado às 10:00." */
export function openLine(store: StoreFacts) {
  if (store.isOpen) {
    return store.closesAt ? `🟢 Abertos agora, até ${store.closesAt}.` : '🟢 Abertos agora.'
  }
  return store.opensAt ? `🔴 Fechados agora. Abrimos ${store.opensAt}.` : '🔴 Fechados agora.'
}

/** "Pedidos ficam prontos em ~15 min." while open. */
function waitLine(store: StoreFacts) {
  if (!store.isOpen) return null
  return store.waitMinutes > 0
    ? `⏱️ Pedidos ficando prontos em ~${store.waitMinutes} min.`
    : '⏱️ Pedidos saindo na hora.'
}

/**
 * The first answer of a conversation (or to a greeting): who we are, open
 * or not, and what to do next. With the menu's picture on top the first
 * time, so the customer sees what there is without asking.
 */
export function welcome(
  store: StoreFacts,
  firstName: string | null,
  ai: boolean,
  options: { imageId?: string | null } = {}
): Reply {
  const hello = firstName ? `Olá, ${firstName}! 👋` : 'Olá! 👋'
  const status = [openLine(store), waitLine(store)].filter(Boolean).join('\n')
  if (ai) {
    return buttons(
      `${hello} Que bom te ver na *${store.name}*.\n${status}\n\nPosso montar seu pedido por aqui: é só me dizer o que vai querer, por texto ou áudio 🎤. A retirada é no balcão.`,
      [
        { id: buttonId.say(0), title: 'Fazer um pedido' },
        { id: buttonId.orders(), title: 'Meu pedido' },
        { id: buttonId.human(), title: 'Falar com a equipe' },
      ],
      options
    )
  }
  return buttons(
    `${hello} Que bom te ver na *${store.name}*.\n${status}\n\nComo posso ajudar?`,
    [
      { id: buttonId.menu(), title: 'Ver cardápio' },
      { id: buttonId.orders(), title: 'Meu pedido' },
      { id: buttonId.hours(), title: 'Horários' },
    ],
    options
  )
}

/** A carousel takes from 2 to 10 cards (Meta's limits); the web draws at most this many pages. */
export const MENU_CARDS_MAX = 10

/** The menu's words: what it is, the wait, and how to order (`how`: with the AI, without). */
function menuText(store: StoreFacts, ai: boolean, how: { ai: string; plain: string }) {
  const lines = [`📋 *Cardápio da ${store.name}*`, 'Itens e preços de agora.']
  const ready = waitLine(store)
  if (ready) lines.push(ready)
  lines.push(
    '',
    ai ? `Me diga o que vai querer que eu monto o pedido por aqui, ${how.ai}` : how.plain
  )
  return lines.join('\n')
}

/**
 * The menu as one message: its pages in a carousel (one card each, the
 * page whole when tapped, "Ver cardápio" under every card: Meta asks for a
 * button on each), the one page on top of the card, or only the card when
 * the pages couldn't be had. `menu` marks it as the menu with its pages,
 * so it isn't sent twice in a row.
 */
export function menuMessage(store: StoreFacts, ai: boolean, pages: string[] | null): Reply {
  const shown = (pages ?? []).slice(0, MENU_CARDS_MAX)
  if (shown.length === 0) return menuCard(store, ai)
  if (shown.length === 1) return { ...menuCard(store, ai, { imageId: shown[0] }), menu: true }
  const link = { display_text: 'Ver cardápio', url: store.menuUrl }
  return {
    type: 'interactive',
    menu: true,
    interactive: {
      type: 'carousel',
      body: {
        text: cut(
          menuText(store, ai, {
            ai: 'ou, se preferir, toque em *Ver cardápio* e escolha pelo site.',
            plain: 'Deslize para ver as páginas e toque em *Ver cardápio* para pedir pelo site.',
          }),
          BODY_MAX
        ),
      },
      action: {
        cards: shown.map((mediaId, index) => ({
          card_index: index,
          type: 'cta_url',
          header: { type: 'image', image: { id: mediaId } },
          action: { name: 'cta_url', parameters: link },
        })),
      },
    },
  }
}

/** The menu's card: its picture (when given), the prices of now and the link. */
export function menuCard(
  store: StoreFacts,
  ai: boolean,
  options: { imageId?: string | null } = {}
): InteractiveContent {
  const how = {
    ai: 'ou, se preferir, escolha pelo site:',
    plain: 'Toque no botão para escolher e fazer o pedido pelo site:',
  }
  return linkButton(menuText(store, ai, how), 'Abrir cardápio', store.menuUrl, options)
}

export function hours(store: StoreFacts): Reply {
  const lines = ['🕒 *Horários*', openLine(store)]
  if (store.openingHours?.length) lines.push('', ...hoursLines(store.openingHours))
  if (store.address) lines.push('', `📍 ${store.address}`)
  lines.push('', 'Os pedidos são retirados no balcão.')
  return text(lines.join('\n'))
}

export function wait(store: StoreFacts): Reply {
  if (!store.isOpen) return text(openLine(store))
  return text(
    store.waitMinutes > 0
      ? `⏱️ Agora um pedido fica pronto em cerca de *${store.waitMinutes} minutos*.`
      : '⏱️ Agora os pedidos estão saindo na hora!'
  )
}

/** A category of the menu on sale now, as the list and its items show it. */
export type MenuCategory = {
  id: number
  name: string
  items: { name: string; price: number; listPrice: number | null; description: string | null }[]
}

/**
 * The menu by category, in a list (the menu asked again right after its
 * pages): a row per category with how many and from how much; the tap
 * answers that category's items (`categoryItems`). Past 10 categories the
 * rest is on the site, whose link is in the text.
 */
export function categoryList(store: StoreFacts, categories: MenuCategory[]): InteractiveContent {
  const body = [
    `📋 *Cardápio da ${store.name}*`,
    'Escolha uma categoria para ver os itens e os preços de agora.',
    '',
    `Ou veja tudo no site: ${store.menuUrl}`,
  ].join('\n')
  return list(
    body,
    'Ver categorias',
    categories.map((category) => {
      const from = Math.min(...category.items.map((item) => item.price))
      const count = category.items.length
      return {
        id: buttonId.category(category.id),
        title: category.name,
        description: `${count} ${count === 1 ? 'opção' : 'opções'} · a partir de ${brl(from)}`,
      }
    })
  )
}

/**
 * A category's items with their prices, then how to order (`ai`: the AI
 * answers the next words). Never past a text's limit: the items that don't
 * fit are on the site, and how to order always shows.
 */
export function categoryItems(category: MenuCategory, store: StoreFacts, ai: boolean): Reply {
  const foot = [
    '',
    ai
      ? 'Me diga o que vai querer que eu monto o pedido por aqui.'
      : `Para pedir, escolha pelo site: ${store.menuUrl}`,
  ]
  const more = (count: number) => `…e mais ${count} no site: ${store.menuUrl}`
  const lines = [`📋 *${category.name}*`, '']
  let size =
    lines.join('\n').length + foot.join('\n').length + more(category.items.length).length + 2
  for (const [index, item] of category.items.entries()) {
    const was = item.listPrice !== null ? ` ~${brl(item.listPrice)}~` : ''
    const entry = [`• ${item.name}: *${brl(item.price)}*${was}`]
    if (item.description) entry.push(`  _${cut(item.description, 80)}_`)
    const length = entry.join('\n').length + 1
    if (size + length > TEXT_MAX) {
      lines.push(more(category.items.length - index))
      break
    }
    lines.push(...entry)
    size += length
  }
  return text([...lines, ...foot].join('\n'))
}

export type OrderFacts = {
  /** The order's id (numbers start again every day). */
  id?: string
  number: number
  status: string
  total: number
  url: string
  /** "fica pronto em cerca de 12 minutos" while in the kitchen. */
  waitPhrase: string | null
  /** Waiting for the customer to pay online. */
  awaitingPayment: boolean
  /** Already paid (online, or at the counter or on the card machine since). */
  paid?: boolean
  /** Its notices come to this chat (the customer asked about it here, ADR 0025). */
  following?: boolean
  /** Followed from this chat (saved: `whatsapp_wa_id`). */
  followedHere?: boolean
  /** Of today's business day (numbers start again every day). */
  today?: boolean
}

const STATUS: Record<string, string> = {
  pending_payment: 'aguardando o pagamento',
  received: 'na fila da cozinha',
  preparing: 'sendo preparado',
  ready: 'pronto para retirar! 🎉',
  completed: 'retirado',
  cancelled: 'cancelado',
}

/** The phone's latest order with its link, or none. */
export function orderStatus(order: OrderFacts | null, store: StoreFacts, ai: boolean): Reply {
  if (!order) {
    return ai
      ? buttons(
          `Não encontrei pedidos deste número na *${store.name}* nos últimos dias. Quer fazer um agora? É só me dizer o que vai querer.`,
          [
            { id: buttonId.say(0), title: 'Fazer um pedido' },
            { id: buttonId.menu(), title: 'Ver cardápio' },
          ]
        )
      : linkButton(
          `Não encontrei pedidos deste número na *${store.name}* nos últimos dias. Para pedir, use o cardápio:`,
          'Abrir cardápio',
          store.menuUrl
        )
  }
  const lines = [`🧾 *Pedido #${order.number}*`, `Status: ${STATUS[order.status] ?? order.status}`]
  if (order.waitPhrase && (order.status === 'received' || order.status === 'preparing')) {
    lines.push(`Previsão: ${order.waitPhrase}.`)
  }
  lines.push(`Total: ${brl(order.total)}`)
  if (order.awaitingPayment) lines.push('', 'Falta só o pagamento: toque no botão para pagar.')
  else if (order.following && (order.status === 'received' || order.status === 'preparing')) {
    lines.push('', '🔔 Te aviso por aqui quando ficar pronto.')
  }
  return linkButton(
    lines.join('\n'),
    order.awaitingPayment ? 'Pagar pedido' : 'Acompanhar pedido',
    order.url
  )
}

export type SummaryLine = { quantity: number; name: string; details: string[]; total: number }

export type CartSummary = {
  lines: SummaryLine[]
  subtotal: number
  promotionSavings: number
  total: number
}

/** The cart as the API priced it, with Confirmar / Alterar / Cancelar for this version. */
/**
 * The cart with its total and the confirm buttons. A long cart (many lines,
 * notes) passes the interactive body's limit: the lines go as a text first,
 * so the total is never cut off above "Confirmar pedido".
 */
export function cartSummary(summary: CartSummary, version: number): Reply[] {
  const lines = summary.lines.map((line) => {
    const details = line.details.length ? `\n   _${line.details.join(' · ')}_` : ''
    return `• ${line.quantity}x ${line.name}: ${brl(line.total)}${details}`
  })
  const savings =
    summary.promotionSavings > 0 ? `🏷️ Promoção: −${brl(summary.promotionSavings)}\n` : ''
  const close = `${savings}💰 *Total: ${brl(summary.total)}*\n\nRetirada no balcão. Posso confirmar?`
  const choices = [
    { id: buttonId.confirm(version), title: 'Confirmar pedido' },
    { id: buttonId.edit(version), title: 'Alterar' },
    { id: buttonId.cancel(version), title: 'Cancelar' },
  ]
  const whole = `🧾 *Resumo do pedido*\n\n${lines.join('\n')}\n\n${close}`
  if (whole.length <= BODY_MAX) return [buttons(whole, choices)]
  return [text(`🧾 *Resumo do pedido*\n\n${lines.join('\n')}`), buttons(close, choices)]
}

const PAY_LABEL: Record<PayChoice, string> = {
  pix: 'Pix',
  card: 'Cartão',
  counter: 'Pagar na retirada',
}

/** How to pay: the store's online methods (and the counter, when it takes it). */
export function payChoice(methods: PayChoice[], version: number): Reply {
  const online = methods.some((method) => method !== 'counter')
  return buttons(
    `💳 *Como prefere pagar?*${online ? '\nPix e cartão são pagos pelo link seguro do pedido.' : ''}`,
    methods.map((method) => ({ id: buttonId.pay(method, version), title: PAY_LABEL[method] }))
  )
}

export function orderPlaced(order: OrderFacts, method: PayChoice): Reply {
  const head = `✅ *Pedido #${order.number} feito!*\nTotal: ${brl(order.total)}`
  if (order.awaitingPayment) {
    const how = method === 'pix' ? 'o Pix' : 'o cartão'
    return linkButton(
      `${head}\n\nToque no botão para pagar com ${how}. Assim que o pagamento for confirmado, o pedido vai para a cozinha. 👨‍🍳`,
      'Pagar pedido',
      order.url
    )
  }
  const when = order.waitPhrase ? `\nPrevisão: ${order.waitPhrase}.` : ''
  const payment = order.paid ? 'Pagamento recebido.' : 'O pagamento é na retirada, no balcão.'
  return linkButton(
    `${head}${when}\n\n${payment} Te aviso por aqui quando estiver pronto. 🙌`,
    'Acompanhar pedido',
    order.url
  )
}

export const replies = {
  emptyCart: () =>
    text('Seu pedido ainda está vazio. Me diga o que vai querer que eu monto para você. 😉'),
  cartCleared: () =>
    text('Pronto, cancelei esse pedido. Quando quiser começar de novo, é só me chamar. 😉'),
  editCart: (ai: boolean, menuUrl: string) =>
    ai
      ? text('Claro! O que você quer mudar? Pode tirar, trocar ou acrescentar itens.')
      : linkButton('Para mudar o pedido, use o cardápio:', 'Abrir cardápio', menuUrl),
  payMethodUnavailable: () =>
    text('Essa forma de pagamento não está disponível agora. Escolha outra, por favor.'),
  staleButton: () =>
    text(
      'Esse botão é de uma versão anterior do pedido. Confira o resumo mais recente, logo acima. 👆'
    ),
  /** `atOpening`: closed, and someone has the conversation from the opening (inside the window). */
  handoff: (store: StoreFacts, atOpening = false) => {
    if (store.isOpen) {
      return text(
        `Certo! Já chamei alguém da equipe da *${store.name}* para continuar com você por aqui. Pode deixar sua mensagem que já te respondem. 🙂`
      )
    }
    const when = store.opensAt ? ` (abrimos ${store.opensAt})` : ''
    return text(
      atOpening
        ? `Certo! Deixei avisada a equipe da *${store.name}*. Estamos fechados agora${when}: assim que abrirmos, alguém continua com você por aqui. Pode deixar sua mensagem. 🙂`
        : `Certo! Deixei avisada a equipe da *${store.name}*. Estamos fechados agora${when}. Quando abrirmos, é só mandar uma mensagem por aqui que alguém da equipe te responde. 🙂`
    )
  },
  audioUnavailable: () =>
    text('Ainda não consigo ouvir áudios por aqui. 🙏 Pode me escrever o que precisa?'),
  audioLimit: () =>
    text('Por hoje não consigo ouvir mais áudios por aqui. Pode me escrever, por favor? 🙏'),
  audioTooLong: () =>
    text('Esse áudio ficou um pouco longo para mim. 🙏 Pode resumir ou escrever?'),
  audioNotUnderstood: () =>
    text('Não consegui entender o áudio. 🙏 Pode mandar de novo ou escrever?'),
  unsupported: () => text('Por aqui eu entendo textos e áudios. 🙂 Me conta o que você precisa?'),
  busy: (menuUrl: string) =>
    linkButton(
      'Estou com muitas conversas agora. 🙏 Você pode pedir direto pelo cardápio, ou escrever "atendente" para falar com a equipe.',
      'Abrir cardápio',
      menuUrl
    ),
  failed: (menuUrl: string) =>
    linkButton(
      'Tive um probleminha aqui. 🙏 Você pode pedir direto pelo cardápio, ou escrever "atendente" para falar com a equipe.',
      'Abrir cardápio',
      menuUrl
    ),
  closed: (store: StoreFacts) =>
    linkButton(
      `A *${store.name}* não está recebendo pedidos por aqui agora.${store.opensAt ? ` Abrimos ${store.opensAt}.` : ''}`,
      'Abrir cardápio',
      store.menuUrl
    ),
}
