/**
 * Order notices asked first (ADR 0025 addendum), the parts without I/O:
 * what the question's quick replies send back, whether the 24-hour window
 * their tap opened is still open, and the notices as free text inside it
 * (laid out with line breaks, which a template variable can't hold, and
 * free: Meta charges nothing for messages inside the window).
 */
import { DateTime } from 'luxon'
import { linkButton, type Reply, text } from '#attendant/replies'
import type { NoticeKind } from '#whatsapp/templates'

export type NoticeAnswer = 'yes' | 'no'

const PREFIX = 'notices'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The quick replies' payloads, in the template's order (Sim, Não). */
export function noticePayloads(orderId: string) {
  return [`${PREFIX}:yes:${orderId}`, `${PREFIX}:no:${orderId}`]
}

/** A tap on the question (`button.payload`): the answer and the order, or null (anything else). */
export function parseNoticePayload(payload: string | null | undefined) {
  const [prefix, answer, orderId, ...rest] = (payload ?? '').split(':')
  if (prefix !== PREFIX || rest.length > 0 || !orderId || !UUID.test(orderId)) return null
  if (answer !== 'yes' && answer !== 'no') return null
  return { answer: answer as NoticeAnswer, orderId }
}

/**
 * The window the customer's tap opened: 24 hours, less an hour so a
 * message queued just before it closes still leaves in time through the
 * job's retries (Meta refuses free text once it closed).
 */
export const WINDOW_MINUTES = 23 * 60

export function windowOpen(answeredAt: DateTime | null, now = DateTime.now()) {
  return Boolean(answeredAt && now.diff(answeredAt, 'minutes').minutes < WINDOW_MINUTES)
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
  /** "fica pronto em cerca de 20 minutos". */
  wait: string
  trackingUrl: string
}

const itemLines = (facts: NoticeFacts) => facts.items.map((item) => `• ${item}`).join('\n')

/** The answer to their tap: "Sim" tells the order again, laid out; "Não" leaves the link. */
export function answerReply(answer: NoticeAnswer, facts: NoticeFacts): Reply {
  if (answer === 'no') {
    return linkButton(
      `Tudo bem, ${facts.customer}! Não vou mandar outros avisos do pedido nº ${facts.number}. 👍\n\nSe quiser acompanhar, é só abrir a página do pedido.`,
      'Acompanhar pedido',
      facts.trackingUrl
    )
  }
  return text(
    [
      `Combinado, ${facts.customer}! 😉 Te aviso por aqui como o pedido nº ${facts.number} for andando.`,
      '',
      '🧾 *Itens*',
      itemLines(facts),
      '',
      `💰 *Total: ${facts.total}*`,
      `🛍️ Retirada no balcão: ${facts.wait}.`,
    ].join('\n')
  )
}

/** A notice as free text, inside the window; null for "received" (the question itself). */
export function freeNotice(kind: NoticeKind, facts: NoticeFacts): Reply | null {
  switch (kind) {
    case 'preparing':
      return linkButton(
        [
          `👨‍🍳🔥 *Já estamos preparando* o seu pedido nº ${facts.number}!`,
          '',
          itemLines(facts),
          '',
          `🛍️ Retirada no balcão: ${facts.wait}.`,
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
    default:
      return null
  }
}
