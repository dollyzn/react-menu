import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import { DateTime } from 'luxon'
import type {
  AssistantFoundOrders,
  AssistantOrdersNow,
  AssistantPayLater,
  AssistantOrderDetails,
} from '@react-menu/contracts'
import OrderStatus from '#enums/order_status'
import OrderCancellationService from '#services/order_cancellation_service'
import OrderRepository, { type HistoryFilters } from '#repositories/order_repository'
import PaymentService from '#services/payment_service'
import {
  type ToolDefinition,
  ToolError,
  dateField,
  everyone,
  isoDate,
  itemsLine,
  managers,
  maskPhone,
  money,
  noInput,
  object,
  onBoard,
  orderOfCard,
  orderOnScreen,
  orderRef,
  period,
} from '#assistant/tools/shared'

/** Orders: the board now, the history, "pagar depois", one order's details, cancelling. */

export const ordersNow: ToolDefinition = {
  name: 'orders_now',
  description:
    'Quadro de pedidos de hoje que ainda não foram entregues (na fila, em preparo, prontos, e os do PDV esperando pagamento na maquininha): cliente, itens, há quantos minutos, se passou do tempo de retirada da loja e quanto falta receber.',
  inputSchema: object({}),
  validate: (input) => noInput.validate(input),
  roles: everyone,
  async run(_input, ctx): Promise<AssistantOrdersNow> {
    const orders = await app.container.make(OrderRepository)
    const now = DateTime.now()
    const today = await orders.listInStore(ctx.store.id, {
      statuses: [
        OrderStatus.PENDING_PAYMENT,
        OrderStatus.RECEIVED,
        OrderStatus.PREPARING,
        OrderStatus.READY,
      ],
    })
    const open = today.filter(onBoard)
    const eta = ctx.store.pickupEtaMinutes
    const counts: AssistantOrdersNow['counts'] = {}
    for (const order of open) counts[order.status] = (counts[order.status] ?? 0) + 1
    return {
      etaMinutes: eta,
      counts,
      orders: open.map((order) => {
        const minutes = Math.max(0, Math.floor(now.diff(order.createdAt, 'minutes').minutes))
        return {
          id: order.id,
          number: order.number,
          customerName: order.customerName,
          status: order.status,
          channel: order.channel,
          minutes,
          late:
            minutes > eta &&
            [OrderStatus.RECEIVED, OrderStatus.PREPARING].includes(
              order.status as typeof OrderStatus.RECEIVED
            ),
          items: itemsLine(order),
          amountDue: money(order.total - order.amountPaid),
          partnerName: order.partner?.name ?? null,
          cancelRequested: (order.cancelRequests ?? []).length > 0,
        }
      }),
    }
  },
}

const findOrdersInput = vine.create(
  vine.object({
    from: isoDate,
    to: isoDate,
    search: vine.string().trim().maxLength(80).optional(),
    status: vine.array(vine.enum(Object.values(OrderStatus))).optional(),
  })
)

export const findOrders: ToolDefinition = {
  name: 'find_orders',
  description:
    'Busca no histórico de pedidos de um período (até 20, mais recentes primeiro): por nome do cliente, número do pedido ou parte do telefone, e por status. Use para "o pedido da Ana", "pedidos cancelados ontem".',
  inputSchema: object(
    {
      from: dateField('Primeiro dia (AAAA-MM-DD).'),
      to: dateField('Último dia, inclusive.'),
      search: { type: 'string', description: 'Opcional: nome, número (#12) ou parte do telefone.' },
      status: {
        type: 'array',
        description: 'Opcional: só estes status.',
        items: { type: 'string', enum: Object.values(OrderStatus) },
      },
    },
    ['from', 'to']
  ),
  validate: (input) => findOrdersInput.validate(input),
  roles: managers,
  async run(input: Infer<typeof findOrdersInput>, ctx): Promise<AssistantFoundOrders> {
    const range = period(input.from, input.to)
    const orders = await app.container.make(OrderRepository)
    const page = await orders.listHistoryInStore(ctx.store.id, {
      createdAt: `${range.from}~${range.to}`,
      customerName: input.search || undefined,
      status: input.status?.length ? input.status : undefined,
      page: 1,
      perPage: 20,
    } as HistoryFilters)
    return {
      total: page.total,
      orders: page.all().map((order) => ({
        id: order.id,
        number: order.number,
        date: order.businessDate.toISODate()!,
        customerName: order.customerName,
        status: order.status,
        channel: order.channel,
        paymentMethod: order.paymentMethod,
        total: order.total,
        items: itemsLine(order),
      })),
    }
  },
}

const payLaterInput = vine.create(
  vine.object({ search: vine.string().trim().maxLength(80).optional() })
)

/** Debtors listed at most, and orders of each. */
const MAX_DEBTORS = 12
const MAX_DEBTOR_ORDERS = 20

export const payLaterOpen: ToolDefinition = {
  name: 'pay_later_open',
  description:
    'Pedidos em "Pagar depois" (fiado) ainda não recebidos, de qualquer dia: quantidade, total, quem deve mais e os pedidos de cada um (número, dia e quanto falta). Com search, só o cliente procurado (nome, ou os últimos dígitos do telefone). Os telefones vêm só com os últimos dígitos.',
  inputSchema: object({
    search: {
      type: 'string',
      description: 'Opcional: nome do cliente ou os últimos dígitos do telefone.',
    },
  }),
  validate: (input) => payLaterInput.validate(input),
  roles: managers,
  async run(input: Infer<typeof payLaterInput>, ctx): Promise<AssistantPayLater> {
    const orders = await app.container.make(OrderRepository)
    const { data, meta, found } = await orders.listPayLaterCustomersInStore(ctx.store.id, {
      customer: input.search,
      perPage: MAX_DEBTORS,
    })
    return {
      count: found.orders,
      total: found.due,
      // Models also send an empty one for "no search".
      search: input.search || null,
      customers: meta.total,
      // The model provider doesn't need the customers' numbers.
      debtors: data.map((debtor) => ({
        name: debtor.name,
        phone: maskPhone(debtor.phone),
        orders: debtor.orders.length,
        due: debtor.due,
        list: debtor.orders.slice(0, MAX_DEBTOR_ORDERS).map((order) => ({
          number: order.number,
          date: order.businessDate.toISODate()!,
          due: order.amountDue,
        })),
      })),
    }
  },
}

const orderDetailsInput = vine.create(vine.object(orderRef))

export const orderDetails: ToolDefinition = {
  name: 'order_details',
  description:
    'Detalhes de um pedido pelo número (de hoje, ou de outro dia com date): cliente, itens com adicionais e observações, status e quando mudou, canal, forma de pagamento, desconto e acréscimo, total, quanto já foi pago e quanto falta. Atendentes: só os pedidos que estão no quadro de hoje.',
  inputSchema: object(
    {
      number: { type: 'integer', description: 'O número do pedido (#12 → 12).' },
      date: dateField('Opcional: o dia do pedido (AAAA-MM-DD); padrão hoje.'),
    },
    ['number']
  ),
  validate: (input) => orderDetailsInput.validate(input),
  roles: everyone,
  async run(input: Infer<typeof orderDetailsInput>, ctx): Promise<AssistantOrderDetails> {
    const order = await orderOnScreen(ctx, input)
    return {
      id: order.id,
      number: order.number,
      date: order.businessDate.toISODate()!,
      customerName: order.customerName,
      customerPhone: maskPhone(order.customerPhone),
      status: order.status,
      channel: order.channel,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      payLater: Boolean(order.payLaterAt),
      subtotal: order.subtotal,
      couponDiscount: order.couponDiscount,
      discount: order.manualDiscount,
      surcharge: order.surcharge,
      total: order.total,
      amountPaid: order.amountPaid,
      amountDue: money(order.total - order.amountPaid),
      notes: order.notes,
      createdAt: order.createdAt.toISO()!,
      partnerName: order.partner?.name ?? null,
      cancelRequest: order.cancelRequests[0] ? { reason: order.cancelRequests[0].reason } : null,
      lines: order.items.map((line) => ({
        name: line.displayName ?? line.name,
        quantity: line.quantity,
        total: line.total,
        addons: line.addons.map((addon) =>
          addon.groupName ? `${addon.groupName}: ${addon.name}` : addon.name
        ),
        notes: line.notes,
      })),
      history: order.history.map((row) => ({ status: row.toStatus, at: row.createdAt.toISO()! })),
    }
  },
}

const cancelOrderInput = vine.create(vine.object(orderRef))

export const cancelOrder: ToolDefinition = {
  name: 'cancel_order',
  description:
    'Cancela um pedido pelo número (de hoje, ou de outro dia com date). O estoque volta; o que foi pago online ou na maquininha integrada é estornado automaticamente; dinheiro recebido no balcão precisa ser devolvido à mão. Pede aprovação.',
  inputSchema: object(
    {
      number: { type: 'integer', description: 'O número do pedido.' },
      date: dateField('Opcional: o dia do pedido; padrão hoje.'),
    },
    ['number']
  ),
  validate: (input) => cancelOrderInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof cancelOrderInput>, ctx, toolCallId, saved) {
      const order = await orderOfCard(ctx, input, saved)
      if (order.status === OrderStatus.CANCELLED)
        throw new ToolError(`O pedido #${order.number} já está cancelado.`)
      if (order.status === OrderStatus.COMPLETED) {
        throw new ToolError(`O pedido #${order.number} já foi entregue: não dá para cancelar.`)
      }
      return {
        preview: {
          kind: 'cancel_order',
          toolCallId,
          number: order.number,
          customerName: order.customerName,
          status: order.status,
          total: order.total,
          amountPaid: order.amountPaid,
          items: itemsLine(order),
        },
        state: { orderId: order.id },
      }
    },
    async apply(_input, ctx, state: { orderId: string }) {
      // As the panel's "Cancelar": a charge waiting on the machine leaves it,
      // what a gateway took goes back, a partner who asked is told.
      const cancellation = await app.container.make(OrderCancellationService)
      const order = await cancellation.cancel(ctx.store.id, state.orderId, ctx.user)
      const payments = await app.container.make(PaymentService)
      const refunding = await payments.hasRefundable(order)
      return { number: order.number, status: order.status, refunding }
    },
  },
}
