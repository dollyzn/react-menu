import PaymentAttemptStatus from '#enums/payment_attempt_status'
import OrderStatus from '#enums/order_status'
import type PaymentMethod from '#enums/payment_method'
import type Order from '#models/order'
import { addonLabel } from '#models/order_item_addon'
import type Payment from '#models/payment'
import type Store from '#models/store'
import { cardFeePercents } from '#payments/card_fee'
import type { WaitEstimate } from '#kitchen/wait_estimate'

/** What the tracking page needs to pay: the latest attempt and the options. */
export type CheckoutState = {
  payment: Payment | null
  methods: PaymentMethod[]
}

/** Customer-facing payment attempt: never gateway ids. */
function publicPayment(payment: Payment) {
  const pending = payment.status === PaymentAttemptStatus.PENDING
  return {
    method: payment.method,
    status: payment.status,
    statusDetail: payment.statusDetail,
    amount: payment.amount,
    /** Card fee paid on top of `amount` (0 when the store keeps it). */
    fee: payment.fee,
    pix:
      payment.pixQrCode && pending
        ? {
            qrCode: payment.pixQrCode,
            ticketUrl: payment.pixTicketUrl,
            expiresAt: payment.expiresAt?.toISO() ?? null,
          }
        : null,
    /** 3-D Secure: the bank's page where the payer confirms the card. */
    challenge:
      payment.challengeUrl && pending
        ? { url: payment.challengeUrl, expiresAt: payment.expiresAt?.toISO() ?? null }
        : null,
    /** Development fake gateway: the page offers "Simular pagamento". */
    simulated: payment.gateway === 'fake',
  }
}

/**
 * "Acompanhar pelo WhatsApp" (ADR 0025): the store's chat with the message
 * written, while the order is in progress, and whether it is followed now.
 */
export type WhatsAppFollow = { link: string; following: boolean } | null

/** Customer-facing order (PublicOrder contract): no ids, no phone. */
export function publicOrder(
  order: Order,
  store: Store,
  checkout?: CheckoutState,
  wait: WaitEstimate | null = null,
  whatsapp: WhatsAppFollow = null
) {
  return {
    publicToken: order.publicToken,
    number: order.number,
    customerName: order.customerName,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    subtotal: order.subtotal,
    /** The coupon used (ADR 0029) and what each discount took off the subtotal. */
    couponCode: order.couponCode,
    couponDiscount: order.couponDiscount,
    manualDiscount: order.manualDiscount,
    /** Added by the store (packaging, a service fee), with why. */
    surcharge: order.surcharge,
    surchargeReason: order.surchargeReason,
    total: order.total,
    /** Still to receive at the counter (items added after it was paid). */
    amountDue: order.amountDue,
    notes: order.notes,
    createdAt: order.createdAt.toISO(),
    readyAt: order.readyAt?.toISO() ?? null,
    completedAt: order.completedAt?.toISO() ?? null,
    /** How long it still takes (queue ahead + its own, fried); null once out of the kitchen. */
    wait,
    whatsapp,
    store: {
      name: store.name,
      slug: store.slug,
      pickupEtaMinutes: store.pickupEtaMinutes,
      photoUrl: store.photoUrl,
      address: store.address,
      phone: store.phone,
    },
    // Status changes with their time (needs `history` preloaded).
    timeline: (order.history ?? [])
      .slice()
      .sort((a, b) => a.id - b.id)
      .map((entry) => ({ status: entry.toStatus, at: entry.createdAt.toISO()! })),
    items: order.items.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      unitPrice: line.unitPrice,
      /** The price before a promotion, and its name (null: none). */
      listUnitPrice: line.listUnitPrice,
      promotionName: line.promotionName,
      /** "Leve N, pague M": the free units taken off the line. */
      promotionDiscount: line.promotionDiscount,
      quantity: line.quantity,
      notes: line.notes,
      /** What the line sold for, after a discount given at the POS (`discount`; its reason stays staff's). */
      total: line.total,
      discount: line.discount,
      addons: line.addons.map((addon) => ({
        addonId: addon.addonId,
        name: addon.name,
        groupName: addon.groupName,
        unitPrice: addon.unitPrice,
      })),
    })),
    payment: checkout?.payment ? publicPayment(checkout.payment) : null,
    // Only while the order waits for payment.
    checkout:
      order.status === OrderStatus.PENDING_PAYMENT && checkout
        ? {
            methods: checkout.methods,
            mercadoPagoPublicKey: store.mercadoPagoPublicKey,
            maxInstallments: store.maxInstallments,
            /** Percent per card type the customer pays on top; null: no fee. */
            cardFees: cardFeePercents(store),
          }
        : null,
  }
}

/** Compact order for history lists (PublicOrderSummary contract). */
export function publicOrderSummary(order: Order, store: Pick<Store, 'name' | 'slug'>) {
  return {
    publicToken: order.publicToken,
    number: order.number,
    status: order.status,
    paymentStatus: order.paymentStatus,
    total: order.total,
    createdAt: order.createdAt.toISO(),
    readyAt: order.readyAt?.toISO() ?? null,
    store: { name: store.name, slug: store.slug },
    items: order.items.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      quantity: line.quantity,
      // "Recheio extra: Carne", "Bacon": what makes two lines of one item differ.
      details: line.addons.map(addonLabel),
    })),
  }
}
