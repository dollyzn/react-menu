import type { OpeningInterval } from '#helpers/opening_hours'
import { brl } from '#helpers/money'
import { buttonId, type PayChoice } from '#attendant/intents'

/**
 * What the attendant sends (ADR 0030), pure: texts and Graph's
 * `interactive` objects. Limits are Meta's: a reply button's title has up to
 * 20 characters, a link button's too, an interactive body up to 1024.
 * Unit-tested in `tests/unit/whatsapp_attendant_rules.spec.ts`.
 */

export type Reply =
  { type: 'text'; body: string } | { type: 'interactive'; interactive: Record<string, unknown> }

const BODY_MAX = 1024
const TEXT_MAX = 4096

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

export const text = (body: string): Reply => ({ type: 'text', body: cut(body, TEXT_MAX) })

/** Up to three reply buttons under a text. */
export function buttons(body: string, choices: { id: string; title: string }[]): Reply {
  return {
    type: 'interactive',
    interactive: {
      type: 'button',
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

/** A text with one link button. */
export function linkButton(body: string, label: string, url: string): Reply {
  return {
    type: 'interactive',
    interactive: {
      type: 'cta_url',
      body: { text: cut(body, BODY_MAX) },
      action: { name: 'cta_url', parameters: { display_text: cut(label, 20), url } },
    },
  }
}

export type StoreFacts = {
  name: string
  isOpen: boolean
  /** "hoje às 18:00", "sábado às 10:00"; null when unknown. */
  closesAt: string | null
  opensAt: string | null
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

/** "Aberta agora, até hoje às 18:00." / "Fechada agora. Abre sábado às 10:00." */
export function openLine(store: StoreFacts) {
  if (store.isOpen) {
    return store.closesAt
      ? `Estamos abertos agora, até ${store.closesAt}.`
      : 'Estamos abertos agora.'
  }
  return store.opensAt
    ? `Estamos fechados agora. Abrimos ${store.opensAt}.`
    : 'Estamos fechados agora.'
}

export function welcome(store: StoreFacts, firstName: string | null, ai: boolean): Reply {
  const hello = firstName ? `Olá, ${firstName}! 👋` : 'Olá! 👋'
  const how = ai
    ? 'Pode me dizer o que vai querer (por texto ou áudio) que eu monto o pedido, ou tocar numa opção:'
    : 'Toque numa opção, ou peça pelo cardápio:'
  return buttons(
    `${hello} Aqui é o atendimento da *${store.name}*.\n${openLine(store)}\n\n${how}`,
    [
      { id: buttonId.menu(), title: 'Ver cardápio' },
      { id: buttonId.orders(), title: 'Meu pedido' },
      { id: buttonId.hours(), title: 'Horário' },
    ]
  )
}

/** The menu's link alone in its message, so WhatsApp shows its preview (the store's image). */
export function menuLink(store: StoreFacts): Reply {
  return text(`Este é o nosso cardápio, sempre com os preços de agora 👇\n${store.menuUrl}`)
}

export function hours(store: StoreFacts): Reply {
  const lines = [openLine(store)]
  if (store.openingHours?.length) lines.push('', ...hoursLines(store.openingHours))
  if (store.address) lines.push('', `📍 ${store.address}`)
  lines.push('', 'A retirada é no balcão.')
  return text(lines.join('\n'))
}

export function wait(store: StoreFacts): Reply {
  if (!store.isOpen) return text(openLine(store))
  return text(
    store.waitMinutes > 0
      ? `Agora um pedido fica pronto em cerca de ${store.waitMinutes} minutos. ⏱️`
      : 'Agora o pedido sai na hora! ⏱️'
  )
}

export type OrderFacts = {
  number: number
  status: string
  total: number
  url: string
  /** "fica pronto em cerca de 12 minutos" while in the kitchen. */
  waitPhrase: string | null
  /** Waiting for the customer to pay online. */
  awaitingPayment: boolean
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
export function orderStatus(order: OrderFacts | null, store: StoreFacts): Reply {
  if (!order) {
    return text(
      `Não achei pedidos deste número na ${store.name} nos últimos dias. Para pedir, é só me dizer o que vai querer ou usar o cardápio:\n${store.menuUrl}`
    )
  }
  const parts = [`Pedido *#${order.number}*: ${STATUS[order.status] ?? order.status}.`]
  if (order.waitPhrase && (order.status === 'received' || order.status === 'preparing')) {
    parts.push(`Ele ${order.waitPhrase}.`)
  }
  parts.push(`Total: ${brl(order.total)}.`)
  return linkButton(
    parts.join(' '),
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
export function cartSummary(summary: CartSummary, version: number): Reply {
  const lines = summary.lines.map((line, index) => {
    const details = line.details.length ? ` (${line.details.join(', ')})` : ''
    return `${index + 1}. ${line.quantity}x ${line.name}${details}: ${brl(line.total)}`
  })
  const savings =
    summary.promotionSavings > 0 ? `\nPromoção: −${brl(summary.promotionSavings)}` : ''
  return buttons(
    `🧾 *Seu pedido*\n${lines.join('\n')}${savings}\n*Total: ${brl(summary.total)}*\n\nEstá certo?`,
    [
      { id: buttonId.confirm(version), title: 'Confirmar' },
      { id: buttonId.edit(version), title: 'Alterar' },
      { id: buttonId.cancel(version), title: 'Cancelar' },
    ]
  )
}

const PAY_LABEL: Record<PayChoice, string> = {
  pix: 'Pix',
  card: 'Cartão',
  counter: 'Pagar na retirada',
}

/** How to pay: the store's online methods (and the counter, when it takes it). */
export function payChoice(methods: PayChoice[], version: number): Reply {
  return buttons(
    'Como você prefere pagar? Pix e cartão são pagos pelo link do pedido, com segurança.',
    methods.map((method) => ({ id: buttonId.pay(method, version), title: PAY_LABEL[method] }))
  )
}

export function orderPlaced(order: OrderFacts, method: PayChoice): Reply {
  const head = `✅ Pedido *#${order.number}* feito! Total: ${brl(order.total)}.`
  if (order.awaitingPayment) {
    const how = method === 'pix' ? 'o Pix' : 'o cartão'
    return linkButton(
      `${head}\nToque no botão para pagar com ${how}: o pedido vai para a cozinha assim que o pagamento cair.`,
      'Pagar pedido',
      order.url
    )
  }
  const when = order.waitPhrase ? ` Ele ${order.waitPhrase}.` : ''
  return linkButton(
    `${head}${when}\nO pagamento é na retirada, no balcão. Te aviso por aqui quando ficar pronto.`,
    'Acompanhar pedido',
    order.url
  )
}

export const replies = {
  emptyCart: () =>
    text('Seu pedido ainda está vazio. Me diga o que vai querer, ou peça pelo cardápio.'),
  cartCleared: () => text('Tudo bem, cancelei o pedido. Se quiser começar de novo, é só falar. 😉'),
  editCart: (ai: boolean, menuUrl: string) =>
    text(
      ai
        ? 'Claro! Me diga o que quer mudar (tirar, trocar ou acrescentar).'
        : `Para mudar o pedido, use o cardápio:\n${menuUrl}`
    ),
  staleButton: () =>
    text('Esse botão é de uma versão anterior do pedido. Confira o resumo mais recente. 👆'),
  handoff: (storeName: string) =>
    text(
      `Certo! Chamei alguém da equipe da ${storeName} para continuar com você por aqui. Pode deixar sua mensagem. 🙂`
    ),
  audioUnavailable: () =>
    text('Ainda não consigo ouvir áudios por aqui. 🙏 Pode escrever o que precisa?'),
  audioTooLong: () => text('Esse áudio ficou longo para mim. 🙏 Pode resumir ou escrever?'),
  audioNotUnderstood: () =>
    text('Não consegui entender o áudio. 🙏 Pode escrever ou mandar de novo?'),
  unsupported: () => text('Por aqui eu entendo textos e áudios. 🙂 Me diga o que precisa.'),
  busy: (menuUrl: string) =>
    text(
      `Estou com muitas conversas agora. 🙏 Você pode pedir direto pelo cardápio:\n${menuUrl}\nOu escreva "atendente" para falar com a equipe.`
    ),
  failed: (menuUrl: string) =>
    text(
      `Tive um problema aqui. 🙏 Você pode pedir pelo cardápio:\n${menuUrl}\nOu escreva "atendente" para falar com a equipe.`
    ),
}
