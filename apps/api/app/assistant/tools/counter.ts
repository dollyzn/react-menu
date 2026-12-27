import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import { DateTime } from 'luxon'
import type { AssistantKitchenQueue } from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import { COUNTER_PAYMENT_METHODS } from '#enums/counter_payment_method'
import OrderStatus from '#enums/order_status'
import PaymentStatus from '#enums/payment_status'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { brl } from '#helpers/money'
import type Order from '#models/order'
import { assertNotPartnerOrder } from '#orders/guards'
import OrderRepository from '#repositories/order_repository'
import KitchenService from '#services/kitchen_service'
import OrderService from '#services/order_service'
import {
  CHANGED_SINCE,
  type ToolDefinition,
  ToolError,
  dateField,
  everyone,
  itemsLine,
  linesText,
  managers,
  noInput,
  object,
  orderOfCard,
  orderRef,
} from '#assistant/tools/shared'

/** The counter's work on an order: the kitchen's queue, ready, received, handed over. */

/** Batches listed at most (a rush has a few dozen). */
const MAX_BATCHES = 30

export const kitchenQueue: ToolDefinition = {
  name: 'kitchen_queue',
  description:
    'Fila da cozinha agora, na ordem de fazer e agrupada em lotes iguais como na tela da Cozinha: o que falta fazer, quantas unidades, adicionais, observações e de quais pedidos (date só vem nos que sobraram de outro dia: passe essa data às outras ferramentas). Use para "o que falta fazer", "quantos pastéis de carne na fila". Para o andamento por pedido, use orders_now.',
  inputSchema: object({}),
  validate: (input) => noInput.validate(input),
  roles: managers,
  async run(_input, ctx): Promise<AssistantKitchenQueue> {
    const kitchen = await app.container.make(KitchenService)
    const queue = await kitchen.queue(ctx.store.id)
    // Numbers start again each day, and an order left from yesterday is still here.
    const orders = await app.container.make(OrderRepository)
    const today = DateTime.now().setZone(BUSINESS_TIMEZONE).toISODate()
    const days = await orders.businessDatesInStore(ctx.store.id, [
      ...new Set(queue.flatMap((batch) => batch.units.map((unit) => unit.orderId))),
    ])
    return {
      units: queue.reduce((sum, batch) => sum + batch.quantity, 0),
      total: queue.length,
      batches: queue.slice(0, MAX_BATCHES).map((batch) => {
        // Two lines of one order in the same batch read as one.
        const owners = new Map<string, AssistantKitchenQueue['batches'][number]['orders'][number]>()
        for (const unit of batch.units) {
          const known = owners.get(unit.orderId)
          if (known) known.quantity += unit.quantity
          else {
            const day = days.get(unit.orderId)
            owners.set(unit.orderId, {
              id: unit.orderId,
              number: unit.orderNumber,
              date: day && day !== today ? day : null,
              quantity: unit.quantity,
              partnerName: unit.partnerName,
              cancelRequested: unit.cancelRequested,
            })
          }
        }
        return {
          // Equal items far apart are two batches with one key: the lines tell them apart.
          key: `${batch.key}#${batch.units.map((unit) => unit.lineId).join(',')}`,
          name: batch.name,
          quantity: batch.quantity,
          addons: batch.addons,
          notes: batch.notes,
          orderNotes: batch.orderNotes,
          orders: [...owners.values()],
        }
      }),
    }
  },
}

/** Items the kitchen never sees (drinks): to pick up at the counter before handing over. */
const extrasOf = (order: Order) =>
  linesText(order.items.filter((line) => !line.requiresPreparation)) || null

/** What the kitchen still has to make of an order, by line. */
const unitsLeft = (order: Order) =>
  order.items
    .filter((line) => line.requiresPreparation && line.quantity > line.preparedQuantity)
    .map((line) => ({ lineId: line.id, quantity: line.quantity - line.preparedQuantity }))

/** Why an order can't move any more (or not yet), in the words of the board. */
function assertInStore(order: Order) {
  if (order.status === OrderStatus.CANCELLED) {
    throw new ToolError(`O pedido #${order.number} foi cancelado.`)
  }
  if (order.status === OrderStatus.COMPLETED) {
    throw new ToolError(`O pedido #${order.number} já foi entregue.`)
  }
  if (order.status === OrderStatus.PENDING_PAYMENT) {
    throw new ToolError(
      `O pedido #${order.number} ainda espera o pagamento: só depois dele vai para a cozinha.`
    )
  }
}

/** Ready to leave the store: made, and nobody asked to cancel it. */
function assertDeliverable(order: Order) {
  assertInStore(order)
  if (order.status !== OrderStatus.READY) {
    throw new ToolError(`O pedido #${order.number} ainda não está pronto para entregar.`)
  }
  if (order.cancelRequests.length > 0) {
    throw new ToolError(
      `Há um pedido de cancelamento do #${order.number} aguardando um gerente. Resolva antes de entregar.`
    )
  }
}

/** What "pronto" would finish of an order: refused when there is nothing left. */
function unitsToFinish(order: Order) {
  assertInStore(order)
  const units = unitsLeft(order)
  if (order.status === OrderStatus.READY || units.length === 0) {
    throw new ToolError(`O pedido #${order.number} já está pronto.`)
  }
  return units
}

function assertUnpaid(order: Order) {
  if (order.paymentStatus === PaymentStatus.PAID) {
    throw new ToolError(`O pedido #${order.number} já está pago.`)
  }
}

/** Held for its payment with nothing for the kitchen (drinks): receiving it makes it ready. */
const readyOncePaid = (order: Order) =>
  order.status === OrderStatus.PENDING_PAYMENT &&
  order.items.every((line) => !line.requiresPreparation)

const numberField = {
  type: 'integer',
  description: 'O número do pedido (#12 → 12).',
} as const
const orderDate = dateField('Opcional: o dia do pedido (AAAA-MM-DD); padrão hoje.')

const markReadyInput = vine.create(vine.object(orderRef))

export const markOrderReady: ToolDefinition = {
  name: 'mark_order_ready',
  description:
    'Marca como pronto tudo o que falta de um pedido que está na cozinha (na fila ou em preparo): ele sai da fila da cozinha e vai para "Prontos". Não serve para só uma parte do pedido (isso é na tela da Cozinha). Pede aprovação.',
  inputSchema: object({ number: numberField, date: orderDate }, ['number']),
  validate: (input) => markReadyInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof markReadyInput>, ctx, toolCallId, saved) {
      const order = await orderOfCard(ctx, input, saved)
      const units = unitsToFinish(order)
      const left = new Map(units.map((unit) => [unit.lineId, unit.quantity]))
      return {
        preview: {
          kind: 'order_ready',
          toolCallId,
          number: order.number,
          customerName: order.customerName,
          partnerName: order.partner?.name ?? null,
          cancelRequested: order.cancelRequests.length > 0,
          items: linesText(
            order.items
              .filter((line) => left.has(line.id))
              .map((line) => ({
                name: line.name,
                displayName: line.displayName,
                quantity: left.get(line.id)!,
              }))
          ),
        },
        state: { orderId: order.id, units },
      }
    },
    async apply(_input, ctx, state: { orderId: string; units: ReturnType<typeof unitsLeft> }) {
      const repository = await app.container.make(OrderRepository)
      const orders = await app.container.make(OrderService)
      const before = await repository.findInStore(ctx.store.id, state.orderId)
      // Items added, or some made (or undone) since: the card no longer says what is left.
      if (JSON.stringify(unitsToFinish(before)) !== JSON.stringify(state.units)) {
        throw new ToolError(CHANGED_SINCE)
      }
      await orders.prepareUnits(ctx.store.id, state.units, ctx.user)
      const after = await repository.findInStore(ctx.store.id, state.orderId)
      return { number: after.number, status: after.status }
    },
  },
}

const deliverInput = vine.create(vine.object(orderRef))

export const deliverOrder: ToolDefinition = {
  name: 'deliver_order',
  description:
    'Entrega ao cliente (ou ao parceiro) um pedido pronto e já pago, ou em "Pagar depois". Se ainda falta receber, use receive_payment com deliver. Pede aprovação.',
  inputSchema: object({ number: numberField, date: orderDate }, ['number']),
  validate: (input) => deliverInput.validate(input),
  roles: everyone,
  approval: {
    async preview(input: Infer<typeof deliverInput>, ctx, toolCallId, saved) {
      const order = await orderOfCard(ctx, input, saved)
      assertDeliverable(order)
      const paid = order.paymentStatus === PaymentStatus.PAID
      if (!paid && !order.payLaterAt) {
        assertNotPartnerOrder(order)
        throw new ToolError(
          `Falta receber ${brl(order.amountDue)} do pedido #${order.number}. Receba com receive_payment (deliver: true entrega junto); se não souber como foi pago, pergunte.`
        )
      }
      return {
        preview: {
          kind: 'deliver_order',
          toolCallId,
          number: order.number,
          customerName: order.customerName,
          partnerName: order.partner?.name ?? null,
          items: itemsLine(order),
          extras: extrasOf(order),
          // "Pagar depois" goes unpaid: the card says how much stays open.
          owed: paid ? 0 : order.amountDue,
        },
        state: { orderId: order.id, owed: paid ? 0 : order.amountDue },
      }
    },
    async apply(_input, ctx, state: { orderId: string; owed: number }) {
      const repository = await app.container.make(OrderRepository)
      const orders = await app.container.make(OrderService)
      const before = await repository.findInStore(ctx.store.id, state.orderId)
      // It would leave owing more than the card said (a surcharge added since).
      if (before.amountDue > state.owed) throw new ToolError(CHANGED_SINCE)
      const order = await orders.complete(ctx.store.id, state.orderId, ctx.user)
      return { number: order.number, status: order.status }
    },
  },
}

const receiveInput = vine.create(
  vine.object({
    ...orderRef,
    method: vine.enum(COUNTER_PAYMENT_METHODS),
    deliver: vine.boolean().optional(),
  })
)

export const receivePayment: ToolDefinition = {
  name: 'receive_payment',
  description:
    'Registra que o cliente pagou no balcão tudo o que falta de um pedido: dinheiro, Pix direto da loja, crédito ou débito numa máquina de fora do sistema. Não cobra na maquininha integrada (isso é no quadro ou no PDV) nem recebe parte do valor. Com deliver, entrega o pedido pronto na mesma aprovação. Só chame sabendo como foi pago: se a pessoa não disse, pergunte. Pede aprovação.',
  inputSchema: object(
    {
      number: numberField,
      date: orderDate,
      method: {
        type: 'string',
        enum: COUNTER_PAYMENT_METHODS,
        description: 'Como foi pago: cash (dinheiro), pix, credit (crédito) ou debit (débito).',
      },
      deliver: {
        type: 'boolean',
        description:
          'true quando a pessoa também pediu para entregar (o pedido precisa estar pronto).',
      },
    },
    ['number', 'method']
  ),
  validate: (input) => receiveInput.validate(input),
  roles: everyone,
  approval: {
    async preview(input: Infer<typeof receiveInput>, ctx, toolCallId, saved) {
      const order = await orderOfCard(ctx, input, saved)
      assertUnpaid(order)
      assertNotPartnerOrder(order)
      // Cancelled, or inside a charge waiting on the machine: the panel's own reasons.
      const orders = await app.container.make(OrderService)
      await orders.assertReceivable(order, input.method)
      const deliver = input.deliver ?? false
      // Only drinks, held for its payment: ready as soon as it is received.
      const readyNow = readyOncePaid(order)
      if (deliver && order.status === OrderStatus.PENDING_PAYMENT && !readyNow) {
        throw new ToolError(
          `O pedido #${order.number} só vai para a cozinha depois do pagamento: receba sem entregar (deliver: false).`
        )
      }
      if (deliver && !readyNow) assertDeliverable(order)
      return {
        preview: {
          kind: 'receive_payment',
          toolCallId,
          number: order.number,
          customerName: order.customerName,
          method: input.method,
          amount: order.amountDue,
          alreadyPaid: order.amountPaid,
          // Held for its payment: receiving sends it to the kitchen.
          toKitchen: order.status === OrderStatus.PENDING_PAYMENT && !readyNow,
          deliver,
          items: itemsLine(order),
          extras: deliver ? extrasOf(order) : null,
        },
        state: { orderId: order.id, amount: order.amountDue },
      }
    },
    async apply(
      input: Infer<typeof receiveInput>,
      ctx,
      state: { orderId: string; amount: number }
    ) {
      const repository = await app.container.make(OrderRepository)
      const orders = await app.container.make(OrderService)
      const order = await repository.findInStore(ctx.store.id, state.orderId)
      // Received by someone else since the card, even the same way: never
      // "recebi" (`refuseRepeat` checks it again on the locked order).
      assertUnpaid(order)
      await orders.markPaid(
        order,
        { counterMethod: input.method, expected: state.amount, refuseRepeat: true },
        ctx.user
      )
      const received = { number: order.number, amount: state.amount, method: input.method }
      if (!input.deliver) return { ...received, status: order.status, notDelivered: null }
      try {
        const delivered = await orders.complete(ctx.store.id, state.orderId, ctx.user)
        return { ...received, status: delivered.status, notDelivered: null }
      } catch (error) {
        // The money is in, whatever stopped the hand-over: never an error
        // that reads as "not received".
        const known = error instanceof AppException
        if (!known) logger.error({ err: error, orderId: order.id }, 'Pipo: hand-over failed')
        return {
          ...received,
          status: order.status,
          notDelivered: known ? error.message : 'algo deu errado ao entregar. Tente de novo.',
        }
      }
    },
  },
}
