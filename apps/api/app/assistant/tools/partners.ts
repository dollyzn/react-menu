import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import { DateTime } from 'luxon'
import type { AssistantPartners, AssistantCancelRequests } from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import StorePartner from '#models/store_partner'
import CancelRequestService from '#services/cancel_request_service'
import PartnerCommissionService from '#services/partner_commission_service'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import Order from '#models/order'
import type { ToolContext } from '#assistant/types'
import {
  CHANGED_SINCE,
  type ToolDefinition,
  ToolError,
  dateField,
  isoDate,
  managers,
  money,
  noInput,
  object,
  orderByNumber,
  orderRef,
  period,
} from '#assistant/tools/shared'
import { containing } from '#helpers/like'

/** Partners (ADR 0024): their rules, cancellation requests and settling commissions. */

const ruleLabel = (type: string, value: number) =>
  type === 'percent'
    ? `${value.toLocaleString('pt-BR')}% de cada venda`
    : `R$ ${value.toFixed(2).replace('.', ',')} por unidade vendida`

const partnersInput = vine.create(
  vine.object({ from: isoDate.clone().optional(), to: isoDate.clone().optional() })
)

export const partnersTool: ToolDefinition = {
  name: 'partners',
  description:
    'Parceiros da loja (quem vende o cardápio fora da loja, numa maquininha emprestada, por comissão): por parceiro, vendas e comissão num período (padrão: últimos 30 dias), a comissão a pagar (de todos os tempos, pedidos já entregues ao parceiro), a regra da comissão, se está pausado, maquininha e pessoas. Use para "quanto o parceiro vendeu", "quanto devo de comissão".',
  inputSchema: object({
    from: dateField('Opcional: primeiro dia (AAAA-MM-DD); padrão 30 dias atrás.'),
    to: dateField('Opcional: último dia, inclusive; padrão hoje.'),
  }),
  validate: (input) => partnersInput.validate(input),
  roles: managers,
  async run(input: Infer<typeof partnersInput>, ctx): Promise<AssistantPartners> {
    const today = DateTime.now().setZone(BUSINESS_TIMEZONE)
    const range = period(
      input.from ?? today.minus({ days: 29 }).toISODate()!,
      input.to ?? today.toISODate()!
    )
    const commissions = await app.container.make(PartnerCommissionService)
    const { data } = await commissions.table(ctx.store.id, {
      page: 1,
      perPage: 50,
      sort: [{ column: 'per.sales', direction: 'desc' }],
      filters: { createdAt: `${range.from}~${range.to}` },
    })
    return {
      period: { from: range.from, to: range.to },
      partners: data.map((row) => ({
        id: row.id,
        name: row.name,
        paused: Boolean(row.pausedAt),
        rule: ruleLabel(row.commissionType, row.commissionValue),
        machines: row.terminals.map((terminal) => terminal.name),
        people: row.membersCount,
        orders: row.period.orders,
        sales: row.period.sales,
        commission: row.period.commission,
        toPay: row.toPay,
      })),
    }
  },
}

export const cancelRequestsTool: ToolDefinition = {
  name: 'cancel_requests',
  description:
    'Pedidos de cancelamento que parceiros fizeram e esperam um gerente: o pedido, o cliente, o parceiro e o motivo.',
  inputSchema: object({}),
  validate: (input) => noInput.validate(input),
  roles: managers,
  async run(_input, ctx): Promise<AssistantCancelRequests> {
    const service = await app.container.make(CancelRequestService)
    const pending = await service.listPending(ctx.store.id)
    const orders = await Order.query()
      .where('storeId', ctx.store.id)
      .whereIn(
        'id',
        pending.map((request) => request.order.id)
      )
      .select('id', 'businessDate')
    return {
      requests: pending.map((request) => ({
        number: request.order.number,
        date: orders.find((order) => order.id === request.order.id)?.businessDate.toISODate() ?? '',
        customerName: request.order.customerName,
        partnerName: request.order.partner?.name ?? null,
        reason: request.reason,
        requestedBy: request.requestedBy?.name ?? null,
        status: request.order.status,
        total: request.order.total,
      })),
    }
  },
}

/** A partner by its name (or part of it), in this store. */
async function partnerByName(ctx: ToolContext, name: string) {
  const found = await StorePartner.query()
    .where('storeId', ctx.store.id)
    .whereILike('name', containing(name.trim()))
    .orderBy('name')
  if (found.length === 0) throw new ToolError(`Não achei um parceiro "${name}".`)
  const exact = found.find((partner) => partner.name.toLowerCase() === name.trim().toLowerCase())
  if (!exact && found.length > 1) {
    throw new ToolError(
      `Mais de um parceiro parecido: ${found.map((p) => p.name).join(', ')}. Qual?`
    )
  }
  return exact ?? found[0]
}

const settleInput = vine.create(
  vine.object({
    partner: vine.string().trim().minLength(1).maxLength(80),
    until: isoDate,
    note: vine.string().trim().maxLength(300).optional(),
  })
)

export const settlePartnerCommission: ToolDefinition = {
  name: 'settle_partner_commission',
  description:
    'Registra que a comissão de um parceiro foi paga (o pagamento em si é feito fora do sistema, por Pix ou dinheiro): todas as vendas já entregues ao parceiro até um dia, ainda não acertadas. Pede aprovação mostrando quantas vendas e o valor.',
  inputSchema: object(
    {
      partner: { type: 'string', description: 'O nome do parceiro (ou parte dele).' },
      until: dateField('Até que dia (AAAA-MM-DD), inclusive.'),
      note: { type: 'string', description: 'Opcional: observação ("Pix de sexta").' },
    },
    ['partner', 'until']
  ),
  validate: (input) => settleInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof settleInput>, ctx, toolCallId) {
      const partner = await partnerByName(ctx, input.partner)
      const commissions = await app.container.make(PartnerCommissionService)
      const { rows } = await commissions.sales(ctx.store.id, partner.id, {
        page: 1,
        perPage: 500,
        sort: [],
        filters: { createdAt: `~${input.until}`, settlement: 'to_pay' },
      })
      if (rows.length === 0) {
        throw new ToolError(`${partner.name} não tem comissão a pagar até ${input.until}.`)
      }
      const total = money(rows.reduce((sum, row) => sum + row.commissionAmount, 0))
      return {
        preview: {
          kind: 'settle_partner',
          toolCallId,
          partnerName: partner.name,
          until: input.until,
          orders: rows.length,
          total,
          note: input.note ?? null,
        },
        // Exactly the sales the card counted (a sale handed over meanwhile isn't in it).
        state: { partnerId: partner.id, orderIds: rows.map((row) => row.id), total },
      }
    },
    async apply(
      input: Infer<typeof settleInput>,
      ctx,
      state: { partnerId: string; orderIds: string[]; total: number } | null
    ) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const commissions = await app.container.make(PartnerCommissionService)
      try {
        const settlement = await commissions.settle(
          ctx.store.id,
          state.partnerId,
          { orderIds: state.orderIds, note: input.note ?? null },
          ctx.user
        )
        const partner = await StorePartner.findOrFail(state.partnerId)
        return {
          partnerName: partner.name,
          orders: settlement.ordersCount,
          total: settlement.total,
        }
      } catch (error) {
        if (error instanceof AppException && error.code === 'E_NOT_SETTLEABLE') {
          throw new ToolError(CHANGED_SINCE)
        }
        throw error
      }
    },
  },
}

const answerRequestInput = vine.create(
  vine.object({
    ...orderRef,
    approve: vine.boolean(),
    note: vine.string().trim().maxLength(300).optional(),
  })
)

export const answerCancelRequest: ToolDefinition = {
  name: 'answer_cancel_request',
  description:
    'Responde o pedido de cancelamento que um parceiro fez para um pedido (pelo número, de hoje ou de outro dia com date): aprovar cancela o pedido (o que foi pago na maquininha é estornado sozinho); recusar mantém o pedido. O parceiro é avisado. Pede aprovação.',
  inputSchema: object(
    {
      number: { type: 'integer', description: 'O número do pedido.' },
      date: dateField('Opcional: o dia do pedido; padrão hoje.'),
      approve: {
        type: 'boolean',
        description: 'true: cancelar o pedido; false: recusar o pedido de cancelamento.',
      },
      note: { type: 'string', description: 'Opcional: um recado ao parceiro.' },
    },
    ['number', 'approve']
  ),
  validate: (input) => answerRequestInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof answerRequestInput>, ctx, toolCallId) {
      const order = await orderByNumber(ctx, input.number, input.date)
      const request = order.cancelRequests[0]
      if (!request) {
        throw new ToolError(`O pedido #${order.number} não tem pedido de cancelamento esperando.`)
      }
      return {
        preview: {
          kind: 'cancel_request',
          toolCallId,
          number: order.number,
          customerName: order.customerName,
          partnerName: order.partner?.name ?? null,
          reason: request.reason,
          approve: input.approve,
          amountPaid: order.amountPaid,
          note: input.note ?? null,
        },
        state: { orderId: order.id, requestId: request.id },
      }
    },
    async apply(
      input: Infer<typeof answerRequestInput>,
      ctx,
      state: { orderId: string; requestId: number } | null
    ) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const service = await app.container.make(CancelRequestService)
      const note = input.note ?? null
      if (input.approve)
        await service.approve(ctx.store.id, state.orderId, state.requestId, ctx.user, note)
      else await service.reject(ctx.store.id, state.orderId, state.requestId, ctx.user, note)
      return { number: input.number, approved: input.approve }
    },
  },
}
