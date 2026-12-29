import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import type { JSONSchema7 } from 'ai'
import { COUNTER_PAYMENT_METHODS } from '#enums/counter_payment_method'
import DiscountType from '#enums/discount_type'
import PaymentStatus from '#enums/payment_status'
import StoreRole from '#enums/store_role'
import type { ManualDiscountInput } from '#discounts/manual'
import type Order from '#models/order'
import { assertCanPayLater, assertNotPartnerOrder } from '#orders/guards'
import { foldAccents } from '#helpers/like'
import { brl } from '#helpers/money'
import { digitsOfPhone } from '#helpers/phone'
import OrderRepository from '#repositories/order_repository'
import OrderService, { type OrderAdjustment } from '#services/order_service'
import PayLaterService from '#services/pay_later_service'
import { assertDeliverable, extrasOf, handOver } from '#assistant/tools/counter'
import type { ToolContext } from '#assistant/types'
import {
  CHANGED_SINCE,
  type ToolDefinition,
  ToolError,
  everyone,
  isoDate,
  itemsLine,
  managers,
  maskPhone,
  money,
  object,
  orderFields,
  orderOfCard,
  orderRef,
} from '#assistant/tools/shared'

/** What an order costs and when it is paid: discount, surcharge and "pagar depois". */

const byHand = vine.object({
  type: vine.enum(Object.values(DiscountType)),
  value: vine.number().min(0).max(999999.99),
  reason: vine.string().trim().maxLength(120).optional(),
})

const adjustInput = vine.create(
  vine.object({
    ...orderRef,
    discount: byHand.clone().optional(),
    surcharge: byHand.clone().optional(),
  })
)

const byHandField = (what: string): JSONSchema7 => ({
  ...object(
    {
      type: {
        type: 'string',
        enum: Object.values(DiscountType),
        description: 'percent (%) ou amount (R$).',
      },
      value: {
        type: 'number',
        description: `10 = 10% ou R$ 10. 0 tira o ${what} que o pedido tem.`,
      },
      reason: { type: 'string', description: 'Opcional: o motivo que a pessoa disse.' },
    },
    ['type', 'value']
  ),
  description: `O ${what} do pedido inteiro; substitui o que ele já tem. Deixe de fora para não mexer.`,
})

/** Zero takes it off; left out stays as it is. */
const changeOf = (input?: ManualDiscountInput) =>
  input === undefined ? undefined : input.value > 0 ? input : null

const adjustmentOf = (input: Infer<typeof adjustInput>): OrderAdjustment => ({
  discount: changeOf(input.discount),
  surcharge: changeOf(input.surcharge),
})

export const adjustOrderTotal: ToolDefinition = {
  name: 'adjust_order_total',
  description:
    'Dá um desconto à mão e/ou coloca um acréscimo (embalagem, taxa) num pedido pago no balcão que ainda não recebeu nada; também tira os que ele tem. Os dois no mesmo pedido vão numa chamada só. Atendentes dão desconto até o limite da loja. Não muda preço de item nem pedido pago online. Pede aprovação.',
  inputSchema: object(
    {
      ...orderFields,
      discount: byHandField('desconto'),
      surcharge: byHandField('acréscimo'),
    },
    ['number']
  ),
  validate: (input) => adjustInput.validate(input),
  roles: everyone,
  approval: {
    async preview(input: Infer<typeof adjustInput>, ctx, toolCallId, saved) {
      if (!input.discount && !input.surcharge) {
        throw new ToolError('Diga o desconto ou o acréscimo.')
      }
      const order = await orderOfCard(ctx, input, saved)
      const orders = await app.container.make(OrderService)
      const change = await orders.previewAdjustment(
        order,
        adjustmentOf(input),
        ctx.user,
        ctx.role === StoreRole.MANAGER
      )
      if (!change) {
        throw new ToolError(`O pedido #${order.number} já está assim: ${brl(order.total)}.`)
      }
      return {
        preview: {
          kind: 'adjust_order',
          toolCallId,
          number: order.number,
          customerName: order.customerName,
          before: change.before,
          after: change.after,
          discountReason:
            input.discount && change.after.discount > 0 ? order.manualDiscountReason : null,
          surchargeReason:
            input.surcharge && change.after.surcharge > 0 ? order.surchargeReason : null,
        },
        state: {
          orderId: order.id,
          before: change.before.total,
          after: change.after.total,
        },
      }
    },
    async apply(
      input: Infer<typeof adjustInput>,
      ctx,
      state: { orderId: string; before: number; after: number }
    ) {
      const orders = await app.container.make(OrderService)
      const order = await orders.adjust(
        ctx.store.id,
        state.orderId,
        adjustmentOf(input),
        ctx.user,
        ctx.role === StoreRole.MANAGER,
        { before: state.before, after: state.after }
      )
      return {
        number: order.number,
        total: order.total,
        discount: order.manualDiscount,
        surcharge: order.surcharge,
      }
    },
  },
}

const markPayLaterInput = vine.create(
  vine.object({ ...orderRef, deliver: vine.boolean().optional() })
)

export const markPayLater: ToolDefinition = {
  name: 'mark_pay_later',
  description:
    'Deixa um pedido ainda não pago em "Pagar depois" (fiado): ele pode sair sem pagar e os gerentes acompanham até receber. O pedido precisa ter o telefone do cliente. Com deliver, já entrega o pedido pronto na mesma aprovação. Pede aprovação.',
  inputSchema: object(
    {
      ...orderFields,
      deliver: {
        type: 'boolean',
        description:
          'true quando a pessoa também pediu para entregar (o pedido precisa estar pronto).',
      },
    },
    ['number']
  ),
  validate: (input) => markPayLaterInput.validate(input),
  roles: everyone,
  approval: {
    async preview(input: Infer<typeof markPayLaterInput>, ctx, toolCallId, saved) {
      const order = await orderOfCard(ctx, input, saved)
      assertNotPartnerOrder(order)
      assertCanPayLater(order)
      if (order.payLaterAt) {
        throw new ToolError(`O pedido #${order.number} já está em "Pagar depois".`)
      }
      // The number would go through the model's provider: it is typed on the board.
      if (!order.customerPhone) {
        throw new ToolError(
          `O pedido #${order.number} não tem o telefone de quem vai pagar. Marque pelo quadro de Pedidos, em "Pagar depois (fiado)", que pede o telefone.`
        )
      }
      const deliver = input.deliver ?? false
      if (deliver) assertDeliverable(order)
      return {
        preview: {
          kind: 'pay_later',
          toolCallId,
          number: order.number,
          customerName: order.customerName,
          customerPhone: maskPhone(order.customerPhone),
          owed: order.amountDue,
          deliver,
          items: itemsLine(order),
          extras: deliver ? extrasOf(order) : null,
        },
        state: { orderId: order.id, ...whoOwes(order) },
      }
    },
    async apply(
      input: Infer<typeof markPayLaterInput>,
      ctx,
      state: { orderId: string } & ReturnType<typeof whoOwes>
    ) {
      const payLater = await app.container.make(PayLaterService)
      // The card said how much stays open, and in whose name.
      const asOnTheCard = (locked: Order) => {
        const now = whoOwes(locked)
        if (now.owed !== state.owed || now.name !== state.name || now.phone !== state.phone) {
          throw new ToolError(CHANGED_SINCE)
        }
      }
      const order = await payLater.mark(ctx.store.id, state.orderId, {}, ctx.user, asOnTheCard)
      const marked = { number: order.number, owed: order.amountDue }
      if (!input.deliver) return { ...marked, status: order.status, notDelivered: null }
      return { ...marked, ...(await handOver(ctx, order)) }
    },
  },
}

const whoOwes = (order: Order) => ({
  owed: order.amountDue,
  name: order.customerName,
  phone: maskPhone(order.customerPhone),
})

const debtorLabel = (order: Order) =>
  `${order.customerName} ${maskPhone(order.customerPhone) ?? ''}`

const receiveInput = vine.create(
  vine.object({
    customer: vine.string().trim().minLength(1).maxLength(80),
    orders: vine
      .array(vine.object({ number: orderRef.number.clone(), date: isoDate.clone() }))
      .maxLength(100)
      .optional(),
    method: vine.enum(COUNTER_PAYMENT_METHODS),
  })
)

/** Orders one receipt takes at most, as on the panel. */
const MAX_TOGETHER = 100

/** What the masked phones show: fewer digits could be an order's number, or anyone's. */
const PHONE_END = 4

/**
 * The one customer a name (or the end of a phone) means. Never a guess: with
 * several, or only someone whose name has it in the middle, the person says who.
 */
async function debtorNamed(ctx: ToolContext, search: string) {
  const digits = digitsOfPhone(search)
  if (digits && digits.length < PHONE_END) {
    throw new ToolError(
      `"${search}" não diz qual é o cliente: use o nome ou os ${PHONE_END} últimos dígitos do telefone (pay_later_open mostra de quem é cada pedido).`
    )
  }
  const repository = await app.container.make(OrderRepository)
  const { data } = await repository.listPayLaterCustomersInStore(ctx.store.id, {
    customer: search,
    perPage: 50,
  })
  if (data.length === 0) throw new ToolError(`Não achei fiado em aberto de "${search}".`)
  const list = (debtors: typeof data) =>
    debtors
      .slice(0, 8)
      .map((row) => `${row.name}${row.phone ? ` (${maskPhone(row.phone)})` : ''}: ${brl(row.due)}`)
      .join('; ')

  // "marcia" is Márcia, and "Ana" is Ana (or Ana Souza), never Mariana.
  const name = foldAccents(search)
  const exact = data.filter((debtor) => foldAccents(debtor.name.trim()) === name)
  const byWord = data.filter((debtor) => ` ${foldAccents(debtor.name)}`.includes(` ${name}`))
  const meant = digits ? data : exact.length > 0 ? exact : byWord
  if (meant.length === 0) {
    throw new ToolError(
      `Não achei fiado em aberto de "${search}". Parecido: ${list(data)}. Pergunte se é essa pessoa e use o nome completo.`
    )
  }
  if (meant.length === 1) return meant[0]
  throw new ToolError(
    `Mais de um cliente com fiado bate com "${search}": ${list(meant)}. Pergunte qual e use o nome completo ou os últimos dígitos do telefone.`
  )
}

async function ordersToReceive(ctx: ToolContext, input: Infer<typeof receiveInput>) {
  const debtor = await debtorNamed(ctx, input.customer)
  // Models also send an empty list for "all of them"; the card names each one.
  if (!input.orders?.length) return debtor.orders
  return input.orders.map((ref) => {
    const order = debtor.orders.find(
      (open) => open.number === ref.number && open.businessDate.toISODate() === ref.date
    )
    if (!order) {
      throw new ToolError(
        `${debtor.name} não tem o pedido #${ref.number} de ${ref.date} em aberto no fiado.`
      )
    }
    return order
  })
}

export const receivePayLater: ToolDefinition = {
  name: 'receive_pay_later',
  description:
    'Registra que um cliente pagou no balcão o fiado ("Pagar depois"): todos os pedidos em aberto dele ou, com orders, só alguns, cada um pelo que falta, tudo do mesmo jeito. Não recebe um valor parcial nem cobra na maquininha integrada (isso é em Pedidos › Pagar depois). Só chame sabendo como foi pago. Pede aprovação.',
  inputSchema: object(
    {
      customer: {
        type: 'string',
        description:
          'O nome do cliente, ou os 4 últimos dígitos do telefone dele. Nunca o número de um pedido.',
      },
      orders: {
        type: 'array',
        description:
          'Opcional: só estes pedidos (número e dia, de pay_later_open). De fora: todos os abertos do cliente.',
        items: object(
          {
            number: orderFields.number,
            date: { type: 'string', format: 'date', description: 'O dia do pedido (AAAA-MM-DD).' },
          },
          ['number', 'date']
        ),
      },
      method: {
        type: 'string',
        enum: COUNTER_PAYMENT_METHODS,
        description: 'Como foi pago: cash (dinheiro), pix, credit (crédito) ou debit (débito).',
      },
    },
    ['customer', 'method']
  ),
  validate: (input) => receiveInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof receiveInput>, ctx, toolCallId, saved) {
      const orders = await app.container.make(OrderService)
      const payLater = await app.container.make(PayLaterService)
      // On approval, the very orders of the card: another may be open by now.
      const open: Order[] = saved?.orderIds
        ? await payLater.ordersIn(ctx.store.id, saved.orderIds)
        : [...new Set(await ordersToReceive(ctx, input))]
      if (open.length > MAX_TOGETHER) {
        throw new ToolError(
          `São ${open.length} pedidos em aberto: receba até ${MAX_TOGETHER} por vez, escolhendo em orders.`
        )
      }
      for (const order of open) {
        if (order.paymentStatus === PaymentStatus.PAID) {
          throw new ToolError(`O pedido #${order.number} de ${order.customerName} já foi recebido.`)
        }
        await orders.assertReceivable(order, input.method)
      }
      const latest = open.reduce((last, order) => (order.createdAt > last.createdAt ? order : last))
      const amount = money(open.reduce((sum, order) => sum + order.amountDue, 0))
      return {
        preview: {
          kind: 'receive_pay_later',
          toolCallId,
          customerName: latest.customerName,
          customerPhone: maskPhone(latest.customerPhone),
          method: input.method,
          amount,
          orders: open.map((order) => ({
            number: order.number,
            date: order.businessDate.toISODate()!,
            due: order.amountDue,
          })),
        },
        state: {
          orderIds: open.map((order) => order.id),
          amount,
          owedBy: Object.fromEntries(open.map((order) => [order.id, debtorLabel(order)])),
        },
      }
    },
    async apply(
      input: Infer<typeof receiveInput>,
      ctx,
      state: { orderIds: string[]; amount: number; owedBy: Record<string, string> }
    ) {
      const payLater = await app.container.make(PayLaterService)
      const result = await payLater.receive(
        ctx.store.id,
        { orderIds: state.orderIds, method: input.method, amount: state.amount },
        ctx.user,
        // Who to charge was corrected on the panel since: not the debt on the card.
        (locked) => {
          if (debtorLabel(locked) !== state.owedBy[locked.id]) throw new ToolError(CHANGED_SINCE)
        }
      )
      // Someone received them the same way meanwhile: never "recebi".
      if (result.orders === 0) throw new ToolError('Esses pedidos já foram recebidos.')
      return { ...result, method: input.method }
    },
  },
}
