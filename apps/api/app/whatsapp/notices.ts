/**
 * Order notices on WhatsApp (ADR 0025), the parts without I/O. The customer
 * asks for them: the tracking page's "Acompanhar pelo WhatsApp" opens the
 * store's chat with "Quero acompanhar meu pedido" written, and their message
 * finds their orders by the number it came from. It also opens the 24-hour
 * window, inside which the notices go as free text (laid out with line
 * breaks, and free: Meta charges nothing for messages inside the window).
 * No templates: a customer who didn't write gets nothing.
 */
import { DateTime } from 'luxon'
import { linkButton, type Reply, text } from '#attendant/replies'

/** The notices a store can turn on or off, in the order they happen. */
export const NOTICE_KINDS = ['preparing', 'ready', 'completed', 'cancelled'] as const
export type NoticeKind = (typeof NOTICE_KINDS)[number]

export type NoticeDefinition = {
  kind: NoticeKind
  /** What it is, in the panel. */
  label: string
  /** When it goes out, in the panel. */
  when: string
  /** On until the store turns it off. */
  defaultOn: boolean
}

export const NOTICES: NoticeDefinition[] = [
  {
    kind: 'preparing',
    label: 'Em preparo',
    when: 'Quando a cozinha já fez parte do pedido (pedidos de um item só vão direto para "pronto").',
    defaultOn: true,
  },
  {
    kind: 'ready',
    label: 'Pronto para retirar',
    when: 'Quando o último item fica pronto.',
    defaultOn: true,
  },
  {
    kind: 'completed',
    label: 'Retirado',
    when: 'Quando o balcão entrega o pedido.',
    defaultOn: true,
  },
  {
    kind: 'cancelled',
    label: 'Cancelado',
    when: 'Quando o pedido é cancelado.',
    defaultOn: true,
  },
]

export function noticeOf(kind: NoticeKind) {
  return NOTICES.find((notice) => notice.kind === kind)!
}

/** What the tracking page's button writes for the customer. */
export const FOLLOW_TEXT = 'Quero acompanhar meu pedido'

const plain = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/**
 * Words that make a message about following something else: saying no,
 * stopping, or asking for another change ("não quero acompanhar, quero
 * cancelar o pedido"). Those go to the attendant, or to a person.
 */
const NOT_FOLLOWING = new Set([
  'nao',
  'parar',
  'pare',
  'sair',
  'cancelar',
  'cancela',
  'cancele',
  'cancelamento',
  'desistir',
  'desisti',
  'trocar',
  'troca',
  'mudar',
  'alterar',
  'tirar',
])

/**
 * A message asking to follow their order: the button's text, or the same
 * words typed by hand ("quero acompanhar o pedido", "Acompanhar pedido!").
 * Short only (a longer message is a conversation, the attendant's), and
 * nothing that says no or asks for another change.
 */
export function isFollowRequest(body: string | null | undefined) {
  const words = plain(body ?? '').split(' ')
  return (
    words.length <= 8 &&
    words.includes('acompanhar') &&
    words.some((word) => word === 'pedido' || word === 'pedidos') &&
    !words.some((word) => NOT_FOLLOWING.has(word))
  )
}

/**
 * The window the customer's message opened: 24 hours, less an hour so a
 * notice queued just before it closes still leaves in time through the
 * job's retries (Meta refuses free text once it closed).
 */
export const WINDOW_MINUTES = 23 * 60

export function windowOpen(followedAt: DateTime | null, now = DateTime.now()) {
  return Boolean(followedAt && now.diff(followedAt, 'minutes').minutes < WINDOW_MINUTES)
}

/** What the texts tell about the order. */
export type NoticeFacts = {
  /** The customer's first name. */
  customer: string
  number: number
  store: string
  /** One per line: "2x Pastel de Carne". */
  items: string[]
  total: string
  /** "fica pronto em cerca de 20 minutos"; null while it waits for payment. */
  wait: string | null
  trackingUrl: string
}

/** Up to 12 lines, then "+N itens": the pickup line stays inside the card's 1024 characters. */
const ITEM_LINES = 12

const itemLines = (facts: NoticeFacts) => {
  const shown = facts.items.length > ITEM_LINES ? facts.items.slice(0, ITEM_LINES - 1) : facts.items
  const lines = shown.map((item) => `• ${item}`)
  const rest = facts.items.length - shown.length
  if (rest > 0) lines.push(`• +${rest} ${rest === 1 ? 'item' : 'itens'}`)
  return lines.join('\n')
}

/** The answer to "Quero acompanhar meu pedido", per order found: the order, laid out. */
export function followReply(facts: NoticeFacts): Reply {
  return text(
    [
      `Combinado, ${facts.customer}! 😉 Te aviso por aqui como o pedido nº ${facts.number} na ${facts.store} for andando.`,
      '',
      '🧾 *Itens*',
      itemLines(facts),
      '',
      `💰 *Total: ${facts.total}*`,
      facts.wait
        ? `🛍️ Retirada no balcão: ${facts.wait}.`
        : '💳 Assim que o pagamento for aprovado, ele vai para a cozinha.',
    ].join('\n')
  )
}

/** No order in progress from this number (one placed with another, or over). */
export function noOrderReply(store: string): Reply {
  return text(
    [
      `Não encontrei nenhum pedido em andamento feito com este número na ${store}. 🤔`,
      '',
      'Se você usou outro número no pedido, acompanhe pela página do pedido.',
    ].join('\n')
  )
}

/** A notice, as free text inside the window. */
export function noticeReply(kind: NoticeKind, facts: NoticeFacts): Reply {
  switch (kind) {
    case 'preparing':
      return linkButton(
        [
          `👨‍🍳🔥 *Já estamos preparando* o seu pedido nº ${facts.number}!`,
          '',
          itemLines(facts),
          ...(facts.wait ? ['', `🛍️ Retirada no balcão: ${facts.wait}.`] : []),
        ].join('\n'),
        'Acompanhar pedido',
        facts.trackingUrl
      )
    case 'ready':
      return text(
        [
          `🎉 Oba, ${facts.customer}! Seu pedido nº ${facts.number} está *pronto para retirar*! 🛍️`,
          '',
          `Pode passar no balcão da ${facts.store}. Estamos te esperando! 😋`,
        ].join('\n')
      )
    case 'completed':
      return text(
        [
          `✅ Pedido nº ${facts.number} retirado!`,
          '',
          `Obrigado pela preferência, ${facts.customer}. Bom apetite! 😊`,
        ].join('\n')
      )
    case 'cancelled':
      return text(
        [
          `😕 ${facts.customer}, seu pedido nº ${facts.number} na ${facts.store} foi *cancelado*.`,
          '',
          'Se ele já estava pago, o valor volta pela mesma forma de pagamento. Em caso de dúvida, fale com a loja.',
        ].join('\n')
      )
  }
}

/** The panel's previews: an example order. */
const EXAMPLE: NoticeFacts = {
  customer: 'Ana',
  number: 42,
  store: 'JJ Pastéis',
  items: ['2x Pastel de Carne', '1x Pastel de Queijo', '1x Coca-Cola Lata'],
  total: 'R$ 43,00',
  wait: 'fica pronto em cerca de 20 minutos',
  trackingUrl: 'https://example.com/pedido/42',
}

/** A reply as the panel previews it: its text and its link button, if any. */
function preview(reply: Reply): { text: string; button: string | null } {
  if (reply.type === 'text') return { text: reply.body, button: null }
  const card =
    reply.type === 'interactive'
      ? (reply.interactive as {
          body?: { text?: string }
          action?: { parameters?: { display_text?: string } }
        })
      : null
  return {
    text: card?.body?.text ?? '',
    button: card?.action?.parameters?.display_text ?? null,
  }
}

export function noticePreview(kind: NoticeKind, store = EXAMPLE.store) {
  return preview(noticeReply(kind, { ...EXAMPLE, store }))
}

export function followPreview(store = EXAMPLE.store) {
  return preview(followReply({ ...EXAMPLE, store }))
}

export function noOrderPreview(store = EXAMPLE.store) {
  return preview(noOrderReply(store))
}
