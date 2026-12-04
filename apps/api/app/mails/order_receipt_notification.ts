import { BaseMail } from '@adonisjs/mail'
import { emailHtml, emailText, type EmailBrand, type EmailContent } from '#mails/layout'
import type { OrderEmailData } from '#mails/order_email_data'

const METHOD_LABEL: Record<string, string> = {
  pix: 'Pix',
  card: 'Cartão',
  mercado_pago: 'Mercado Pago',
}

/**
 * Where the order is when the receipt goes out: still to make (the live
 * wait), ready (or nothing to make), or already handed over (a late receipt).
 */
export type ReceiptPickup = { minutes: number } | 'ready' | 'handed_over'

/** Sent once an online payment is approved: the customer's receipt. */
export default class OrderReceiptNotification extends BaseMail {
  subject: string

  constructor(
    private to: string,
    private store: EmailBrand & { pickup: ReceiptPickup },
    private order: OrderEmailData
  ) {
    super()
    this.subject = `Pagamento confirmado · Pedido #${order.number} · ${store.name}`
  }

  prepare() {
    const { order, store } = this
    const content: EmailContent = {
      preview:
        store.pickup === 'handed_over'
          ? `Recebemos ${order.totalLabel} do pedido #${order.number}.`
          : `Recebemos ${order.totalLabel} do pedido #${order.number}. Ele já está na fila da cozinha.`,
      brand: store,
      eyebrow: 'Pagamento confirmado',
      title: `Obrigado, ${order.customerName.split(' ')[0]}!`,
      highlight: { label: 'Seu pedido', value: `#${order.number}` },
      blocks: [
        {
          type: 'paragraph',
          text:
            store.pickup === 'handed_over'
              ? 'Seu pagamento foi aprovado e o pedido já foi retirado. Bom apetite!'
              : `Seu pagamento foi aprovado e o pedido já está na fila da cozinha. Quando ficar pronto, é só retirar no balcão${store.address ? `: ${store.address}` : ''}.`,
        },
        ...(store.pickup === 'handed_over'
          ? []
          : [
              {
                type: 'callout' as const,
                tone: 'success' as const,
                title:
                  store.pickup === 'ready'
                    ? 'Já pode retirar no balcão'
                    : `Pronto em cerca de ${store.pickup.minutes} ${store.pickup.minutes === 1 ? 'minuto' : 'minutos'}`,
                text: 'Acompanhe pela página do pedido: ela avisa quando estiver pronto.',
              },
            ]),
        { type: 'items', lines: order.lines, totals: order.totals },
        {
          type: 'details',
          rows: [
            ['Pagamento', METHOD_LABEL[order.paymentMethod] ?? order.paymentMethod],
            ['Data', order.paidAtLabel],
            ['Nome no pedido', order.customerName],
          ],
        },
        { type: 'button', label: 'Acompanhar meu pedido', url: order.trackingUrl },
      ],
      footer: 'Guarde este e-mail como comprovante. Dúvidas sobre o pedido? Fale com a loja.',
    }
    this.message.to(this.to).html(emailHtml(content)).text(emailText(content))
  }
}
