import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import type { AssistantDiscounts } from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import DiscountType from '#enums/discount_type'
import PromotionKind from '#enums/promotion_kind'
import { assertCouponRule, normalizeCode } from '#discounts/coupons'
import { assertPromotionRule, promotedPrice, promotionLabel } from '#discounts/promotions'
import CategoryRepository from '#repositories/category_repository'
import CouponRepository from '#repositories/coupon_repository'
import ItemRepository from '#repositories/item_repository'
import CouponService, { type CouponInput } from '#services/coupon_service'
import PromotionService, { type PromotionInput } from '#services/promotion_service'
import type { ToolContext } from '#assistant/types'
import {
  CHANGED_SINCE,
  type ToolDefinition,
  ToolError,
  dateField,
  isoDate,
  managers,
  noInput,
  object,
} from '#assistant/tools/shared'

/** Promotions and coupons (ADR 0029): what is on, creating them and pausing them. */

const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

const brl = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const day = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/')

/** "Seg a Sex", "Sáb e Dom", "Ter, Qui": as the panel's picker sums it up. */
function daysLabel(weekdays: number[] | null) {
  if (!weekdays || weekdays.length === 7) return 'Todos os dias'
  const sorted = [...weekdays].sort((a, b) => a - b)
  if (sorted.join() === '1,2,3,4,5') return 'Seg a Sex'
  if (sorted.join() === '0,6') return 'Fim de semana'
  // Monday first, as people read a week.
  return [...sorted.filter((d) => d !== 0), ...sorted.filter((d) => d === 0)]
    .map((d) => DAYS[d])
    .join(', ')
}

function periodLabel(startsOn: string | null, endsOn: string | null) {
  if (startsOn && endsOn) return `de ${day(startsOn)} a ${day(endsOn)}`
  if (startsOn) return `a partir de ${day(startsOn)}`
  if (endsOn) return `até ${day(endsOn)}`
  return null
}

/** "Seg a Sex · 14:00–17:00 · até 31/12". */
export function promotionWhen(rule: {
  weekdays: number[] | null
  startTime: string | null
  endTime: string | null
  startsOn: string | null
  endsOn: string | null
}) {
  return [
    daysLabel(rule.weekdays),
    rule.startTime && rule.endTime ? `${rule.startTime}–${rule.endTime}` : 'o dia todo',
    periodLabel(rule.startsOn, rule.endsOn),
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "20% de desconto (até R$ 10,00)" or "R$ 5,00 de desconto". */
export function couponOff(rule: {
  discountType: DiscountType
  value: number
  maxDiscount: number | null
}) {
  if (rule.discountType === DiscountType.AMOUNT) return `${brl(rule.value)} de desconto`
  const cap = rule.maxDiscount === null ? '' : ` (até ${brl(rule.maxDiscount)})`
  return `${String(rule.value).replace('.', ',')}% de desconto${cap}`
}

/** The coupon's conditions, each a short phrase. */
export function couponRules(rule: {
  minSubtotal: number | null
  usageLimit: number | null
  perCustomerLimit: number | null
  firstOrderOnly: boolean
  startsOn: string | null
  endsOn: string | null
  scoped?: boolean
  items?: { name: string }[]
  categories?: { name: string }[]
}) {
  const scope = [...(rule.categories ?? []), ...(rule.items ?? [])].map((target) => target.name)
  return [
    scope.length > 0 && `só em ${scope.join(', ')}`,
    // Its items and categories were all deleted: it covers nothing.
    rule.scoped && scope.length === 0 && 'sem itens válidos (os itens dele foram apagados)',
    rule.minSubtotal !== null && `pedido mínimo de ${brl(rule.minSubtotal)}`,
    rule.usageLimit !== null &&
      `${rule.usageLimit} ${rule.usageLimit === 1 ? 'uso' : 'usos'} no total`,
    rule.perCustomerLimit !== null && `${rule.perCustomerLimit} por cliente`,
    rule.firstOrderOnly && 'só no primeiro pedido',
    periodLabel(rule.startsOn, rule.endsOn),
  ].filter((phrase): phrase is string => Boolean(phrase))
}

const STATUS_ORDER = { active: 0, scheduled: 1, paused: 2, ended: 3 } as const

export const discountsTool: ToolDefinition = {
  name: 'discounts',
  description:
    'Promoções (preço menor em itens ou categorias, ou "Leve N, pague M", por dias da semana e horário) e cupons (código digitado no checkout ou no PDV) da loja: situação (ativa, agendada, pausada, encerrada), se a promoção está valendo agora, o que cobre, regras e quantas vezes cada cupom foi usado e quanto descontou. Use antes de pausar ou para "quais promoções estão ativas", "quanto o cupom X rendeu".',
  inputSchema: object({}),
  validate: (input) => noInput.validate(input),
  roles: managers,
  async run(_input, ctx): Promise<AssistantDiscounts> {
    const promotions = await app.container.make(PromotionService)
    const coupons = await app.container.make(CouponService)
    const options = { page: 1, perPage: 50, sort: [] }
    const [{ data: promotionRows }, { data: couponRows }] = [
      await promotions.list(ctx.store.id, options, false),
      await coupons.list(ctx.store.id, options, false),
    ]
    return {
      promotions: promotionRows
        .map((promotion) => ({
          id: promotion.id,
          name: promotion.name,
          label: promotion.label,
          status: promotion.status,
          running: promotion.running,
          when: promotionWhen(promotion),
          categories: promotion.categories.map((category) => category.name),
          items: promotion.items.map((item) => item.name),
        }))
        .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]),
      coupons: couponRows
        .map((coupon) => ({
          id: coupon.id,
          code: coupon.code,
          description: coupon.description,
          status: coupon.status,
          off: couponOff(coupon),
          rules: couponRules(coupon),
          uses: coupon.uses,
          usageLimit: coupon.usageLimit,
          discountTotal: coupon.discountTotal,
        }))
        .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]),
    }
  },
}

const time = vine.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const discountType = vine.enum(Object.values(DiscountType))
const amount = vine.number().decimal([0, 2]).min(0.01).max(99999.99)

const promotionInput = vine.create(
  vine.object({
    name: vine.string().trim().minLength(2).maxLength(80),
    discountType,
    value: amount,
    weekdays: vine
      .array(vine.number().withoutDecimals().min(0).max(6))
      .distinct()
      .minLength(1)
      .maxLength(7)
      .optional(),
    startTime: time.clone().optional(),
    endTime: time.clone().optional(),
    startsOn: isoDate.clone().optional(),
    endsOn: isoDate.clone().optional(),
    itemIds: vine.array(vine.string().uuid()).distinct().maxLength(200).optional(),
    categories: vine
      .array(vine.string().trim().minLength(1).maxLength(80))
      .maxLength(50)
      .optional(),
  })
)

type PromotionState = { input: PromotionInput }

/** Categories by their names in this store (case and accents of the menu, any case typed), each once. */
async function categoriesByName(ctx: ToolContext, names: string[]) {
  const categories = await app.container.make(CategoryRepository)
  const all = await categories.allWithItemsInStore(ctx.store.id)
  const matched = names.map((name) => {
    const wanted = name.trim().toLocaleLowerCase('pt-BR')
    const found = all.find((category) => category.name.toLocaleLowerCase('pt-BR') === wanted)
    if (!found) {
      throw new ToolError(
        `Não achei a categoria "${name}". As categorias são: ${all.map((c) => c.name).join(', ')}.`
      )
    }
    return found
  })
  // "Pastéis" and "pastéis" are one category: the promotion takes it once.
  return [...new Map(matched.map((category) => [category.id, category])).values()]
}

export const createPromotion: ToolDefinition = {
  name: 'create_promotion',
  description:
    'Cria uma promoção: baixa o preço de itens (ids do menu_items) e/ou categorias inteiras (pelo nome) em % ou em R$ por unidade, nos dias da semana (0 = domingo … 6 = sábado; sem weekdays: todos) e no horário (startTime e endTime juntos, HH:mm; sem eles: o dia todo), num período opcional. O cardápio online e o PDV aplicam sozinha; não vale para parceiros e não acumula com outra promoção (vale a maior). Pede aprovação mostrando os preços antes e depois.',
  inputSchema: object(
    {
      name: {
        type: 'string',
        description: 'Nome curto que o cliente vê ("Happy hour do pastel").',
      },
      discountType: {
        type: 'string',
        enum: ['percent', 'amount'],
        description: 'percent: %; amount: R$ por unidade.',
      },
      value: { type: 'number', description: 'A porcentagem (até 100) ou o valor em R$.' },
      weekdays: {
        type: 'array',
        items: { type: 'integer', minimum: 0, maximum: 6 },
        description: 'Opcional: dias da semana (0 = domingo … 6 = sábado). Sem: todos os dias.',
      },
      startTime: { type: 'string', description: 'Opcional: começa às HH:mm (com endTime).' },
      endTime: { type: 'string', description: 'Opcional: termina às HH:mm (não incluso).' },
      startsOn: dateField('Opcional: primeiro dia (AAAA-MM-DD).'),
      endsOn: dateField('Opcional: último dia, inclusive (AAAA-MM-DD).'),
      itemIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Ids dos itens (do menu_items).',
      },
      categories: {
        type: 'array',
        items: { type: 'string' },
        description: 'Nomes de categorias inteiras.',
      },
    },
    ['name', 'discountType', 'value']
  ),
  validate: (input) => promotionInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof promotionInput>, ctx, toolCallId) {
      const categories = await categoriesByName(ctx, input.categories ?? [])
      const itemIds = input.itemIds ?? []
      const itemRepo = await app.container.make(ItemRepository)
      const items = await itemRepo.findManyInStore(ctx.store.id, itemIds)
      if (items.length !== itemIds.length) {
        throw new ToolError('Alguns itens não são desta loja: consulte o menu_items de novo.')
      }
      // Pipo creates price promotions only ("Leve N, pague M" is the panel's).
      const rule = {
        name: input.name,
        kind: PromotionKind.PRICE,
        discountType: input.discountType,
        value: input.value,
        weekdays: input.weekdays && input.weekdays.length < 7 ? input.weekdays : null,
        startTime: input.startTime ?? null,
        endTime: input.endTime ?? null,
        startsOn: input.startsOn ?? null,
        endsOn: input.endsOn ?? null,
        itemIds,
        categoryIds: categories.map((category) => category.id),
      }
      try {
        assertPromotionRule(rule)
      } catch (error) {
        if (error instanceof AppException) throw new ToolError(error.message)
        throw error
      }
      // Every item the promotion lowers: those named and those of its categories, once each.
      const covered = new Map<string, { name: string; price: number }>()
      for (const item of items) covered.set(item.id, { name: item.name, price: item.price })
      for (const category of categories) {
        for (const item of category.items)
          covered.set(item.id, { name: item.name, price: item.price })
      }
      const rows = [...covered.values()]
      return {
        preview: {
          kind: 'new_promotion',
          toolCallId,
          name: rule.name,
          label: promotionLabel(rule),
          when: promotionWhen(rule),
          categories: categories.map((category) => category.name),
          items: rows.slice(0, 30).map((row) => ({
            name: row.name,
            price: row.price,
            promotedPrice: promotedPrice(row.price, rule),
          })),
          moreItems: Math.max(0, rows.length - 30),
        },
        state: { input: rule } satisfies PromotionState,
      }
    },
    async apply(_input, ctx, state: PromotionState | null) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const promotions = await app.container.make(PromotionService)
      try {
        const created = await promotions.create(ctx.store.id, state.input)
        return {
          id: created.id,
          name: created.name,
          status: created.status,
          running: created.running,
        }
      } catch (error) {
        if (error instanceof AppException && error.code === 'E_INVALID_PROMOTION_TARGET') {
          throw new ToolError(CHANGED_SINCE)
        }
        throw error
      }
    },
  },
}

const couponInput = vine.create(
  vine.object({
    code: vine
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{3,30}$/),
    description: vine.string().trim().maxLength(200).optional(),
    discountType,
    value: amount,
    maxDiscount: amount.clone().optional(),
    minSubtotal: amount.clone().optional(),
    startsOn: isoDate.clone().optional(),
    endsOn: isoDate.clone().optional(),
    usageLimit: vine.number().withoutDecimals().min(1).max(100000).optional(),
    perCustomerLimit: vine.number().withoutDecimals().min(1).max(100).optional(),
    firstOrderOnly: vine.boolean().optional(),
  })
)

type CouponState = { input: CouponInput }

export const createCoupon: ToolDefinition = {
  name: 'create_coupon',
  description:
    'Cria um cupom: um código (3 a 30 letras, números, "-" ou "_", fica em maiúsculas) que o cliente digita no checkout ou o caixa no PDV, com desconto no pedido em % (com teto opcional, maxDiscount) ou em R$, e regras opcionais: pedido mínimo, total de usos, usos por cliente (pelo celular), só no primeiro pedido, período. Pede aprovação mostrando o cupom.',
  inputSchema: object(
    {
      code: { type: 'string', description: 'O código ("BEMVINDO10").' },
      description: { type: 'string', description: 'Opcional: para a equipe lembrar do que é.' },
      discountType: {
        type: 'string',
        enum: ['percent', 'amount'],
        description: 'percent: % do pedido; amount: R$.',
      },
      value: { type: 'number', description: 'A porcentagem (até 100) ou o valor em R$.' },
      maxDiscount: { type: 'number', description: 'Opcional, só em %: o máximo em R$.' },
      minSubtotal: { type: 'number', description: 'Opcional: pedido mínimo em R$.' },
      startsOn: dateField('Opcional: primeiro dia (AAAA-MM-DD).'),
      endsOn: dateField('Opcional: último dia, inclusive (AAAA-MM-DD).'),
      usageLimit: { type: 'integer', description: 'Opcional: quantas vezes no total.' },
      perCustomerLimit: { type: 'integer', description: 'Opcional: quantas vezes por cliente.' },
      firstOrderOnly: {
        type: 'boolean',
        description: 'Opcional: só no primeiro pedido do cliente.',
      },
    },
    ['code', 'discountType', 'value']
  ),
  validate: (input) => couponInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof couponInput>, ctx, toolCallId) {
      const rule: CouponInput = {
        code: normalizeCode(input.code),
        description: input.description || null,
        discountType: input.discountType,
        value: input.value,
        maxDiscount: input.maxDiscount ?? null,
        minSubtotal: input.minSubtotal ?? null,
        startsOn: input.startsOn ?? null,
        endsOn: input.endsOn ?? null,
        usageLimit: input.usageLimit ?? null,
        perCustomerLimit: input.perCustomerLimit ?? null,
        firstOrderOnly: input.firstOrderOnly ?? false,
      }
      try {
        assertCouponRule(rule)
      } catch (error) {
        if (error instanceof AppException) throw new ToolError(error.message)
        throw error
      }
      const coupons = await app.container.make(CouponRepository)
      if (await coupons.codeTakenInStore(ctx.store.id, rule.code)) {
        throw new ToolError(`Já existe um cupom ${rule.code} nesta loja: escolha outro código.`)
      }
      return {
        preview: {
          kind: 'new_coupon',
          toolCallId,
          code: rule.code,
          description: rule.description,
          off: couponOff(rule),
          rules: couponRules(rule),
        },
        state: { input: rule } satisfies CouponState,
      }
    },
    async apply(_input, ctx, state: CouponState | null) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const coupons = await app.container.make(CouponService)
      try {
        const created = await coupons.create(ctx.store.id, state.input, ctx.user)
        return { id: created.id, code: created.code, status: created.status }
      } catch (error) {
        if (error instanceof AppException && error.code === 'E_COUPON_CODE_TAKEN') {
          throw new ToolError(CHANGED_SINCE)
        }
        throw error
      }
    },
  },
}

const pauseInput = vine.create(
  vine.object({
    kind: vine.enum(['promotion', 'coupon'] as const),
    id: vine.string().uuid(),
    paused: vine.boolean(),
  })
)

type PauseState = { kind: 'promotion' | 'coupon'; id: string }

export const pauseDiscount: ToolDefinition = {
  name: 'pause_discount',
  description:
    'Pausa ou retoma uma promoção ou um cupom (o id vem da tool discounts). Pausado, some do cardápio e do PDV (promoção) ou deixa de ser aceito (cupom) até retomar; nada se apaga. Pede aprovação.',
  inputSchema: object(
    {
      kind: { type: 'string', enum: ['promotion', 'coupon'] },
      id: { type: 'string', description: 'O id (da tool discounts).' },
      paused: { type: 'boolean', description: 'true: pausar; false: retomar.' },
    },
    ['kind', 'id', 'paused']
  ),
  validate: (input) => pauseInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof pauseInput>, ctx, toolCallId) {
      const found = await targetOf(ctx, input.kind, input.id)
      if (found.paused === input.paused) {
        throw new ToolError(
          `${found.name} já está ${input.paused ? 'pausad' : 'ativ'}${input.kind === 'coupon' ? 'o' : 'a'}.`
        )
      }
      return {
        preview: {
          kind: 'pause_discount',
          toolCallId,
          target: input.kind,
          name: found.name,
          detail: found.detail,
          paused: input.paused,
        },
        state: { kind: input.kind, id: input.id } satisfies PauseState,
      }
    },
    async apply(input: Infer<typeof pauseInput>, ctx, state: PauseState | null) {
      if (!state || state.kind !== input.kind || state.id !== input.id) {
        throw new ToolError(CHANGED_SINCE)
      }
      if (state.kind === 'promotion') {
        const promotions = await app.container.make(PromotionService)
        const promotion = await promotions.setPaused(ctx.store.id, state.id, input.paused)
        return { name: promotion.name, paused: promotion.paused, status: promotion.status }
      }
      const coupons = await app.container.make(CouponService)
      const coupon = await coupons.setPaused(ctx.store.id, state.id, input.paused)
      return { name: coupon.code, paused: coupon.paused, status: coupon.status }
    },
  },
}

/** The promotion or coupon of this store (another store's id reads as not found). */
async function targetOf(ctx: ToolContext, kind: 'promotion' | 'coupon', id: string) {
  try {
    if (kind === 'promotion') {
      const promotions = await app.container.make(PromotionService)
      const promotion = await promotions.show(ctx.store.id, id)
      return {
        name: promotion.name,
        paused: promotion.paused,
        detail: `${promotion.label} · ${promotionWhen(promotion)}`,
      }
    }
    const coupons = await app.container.make(CouponRepository)
    const coupon = await coupons.findByIdInStore(ctx.store.id, id)
    return {
      name: coupon.code,
      paused: Boolean(coupon.pausedAt),
      detail: couponOff(coupon),
    }
  } catch (error) {
    if (error instanceof AppException && error.status === 404) {
      throw new ToolError(
        `Não achei ${kind === 'promotion' ? 'a promoção' : 'o cupom'}: consulte discounts de novo.`
      )
    }
    throw error
  }
}
