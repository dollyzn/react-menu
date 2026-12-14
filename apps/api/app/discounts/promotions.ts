import { DateTime } from 'luxon'
import AppException from '#exceptions/app_exception'
import DiscountType from '#enums/discount_type'
import PromotionKind from '#enums/promotion_kind'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'

/**
 * Promotions (ADR 0029): a price off some items or categories that the
 * menu applies by itself, on some days and hours, or "Leve N, pague M"
 * (`bundle`: of every N units in the order, N − M go free). Pure: the
 * service loads the store's promotions, these say which one runs and what
 * an item or an order's lines cost. Unit-tested in
 * `tests/unit/discount_rules.spec.ts`.
 */

export type PromotionRule = {
  id: string
  name: string
  kind: PromotionKind
  /** Price promotions: percent or R$ off each unit. */
  discountType: DiscountType
  value: number
  /** Bundles: leve `buyQuantity`, pague `payQuantity`. */
  buyQuantity: number | null
  payQuantity: number | null
  /** 0 = Sunday … 6 = Saturday, like opening hours; null: every day. */
  weekdays: number[] | null
  /** "HH:mm", end excluded (before the start: past midnight); both null: all day. */
  startTime: string | null
  endTime: string | null
  /** Business dates "YYYY-MM-DD", both included. */
  startsOn: string | null
  endsOn: string | null
  pausedAt: DateTime | null
  itemIds: string[]
  categoryIds: number[]
}

/** What a promotion did to an item: its price now and before. */
export type PromotedPrice = {
  promotion: Pick<PromotionRule, 'id' | 'name'>
  price: number
  listPrice: number
}

const local = (now: DateTime) => now.setZone(BUSINESS_TIMEZONE)
const hhmm = (now: DateTime) => local(now).toFormat('HH:mm')

/**
 * The day a moment belongs to for this promotion: today, or yesterday in
 * the hours after midnight of a window that goes past it (22:00–02:00 at
 * 01:00 is Friday's promotion on Saturday morning, like opening hours).
 * Null when the moment is outside its hours.
 */
function promotionDay(promotion: Pick<PromotionRule, 'startTime' | 'endTime'>, now: DateTime) {
  const today = local(now)
  if (!promotion.startTime || !promotion.endTime) return today
  const time = hhmm(now)
  if (promotion.startTime < promotion.endTime) {
    return time >= promotion.startTime && time < promotion.endTime ? today : null
  }
  // Past midnight (an end at 00:00 is midnight itself).
  if (time >= promotion.startTime) return today
  if (time < promotion.endTime) return today.minus({ days: 1 })
  return null
}

/** Running now: not paused, inside its hours, on one of its days and inside its dates. */
export function isRunning(promotion: PromotionRule, now: DateTime) {
  if (promotion.pausedAt) return false
  const day = promotionDay(promotion, now)
  if (!day) return false
  const date = day.toISODate()!
  if (promotion.startsOn && date < promotion.startsOn) return false
  if (promotion.endsOn && date > promotion.endsOn) return false
  if (promotion.weekdays && !promotion.weekdays.includes(day.weekday % 7)) return false
  return true
}

/**
 * The promotion started or stopped between two moments (the scheduler's
 * last check and now): the screens showing prices read the menu again.
 */
export function windowTurned(promotion: PromotionRule, from: DateTime, to: DateTime) {
  return isRunning(promotion, from) !== isRunning(promotion, to)
}

/** The price of one unit with the promotion, never below zero. */
export function promotedPrice(price: number, rule: Pick<PromotionRule, 'discountType' | 'value'>) {
  // In cents, half up: 20% of R$ 7,99 is R$ 1,60 off, R$ 6,39.
  const cents = Math.round(price * 100)
  const off =
    rule.discountType === DiscountType.PERCENT
      ? Math.round((cents * rule.value) / 100)
      : Math.round(rule.value * 100)
  return Math.max(0, cents - off) / 100
}

export function coversItem(
  promotion: Pick<PromotionRule, 'itemIds' | 'categoryIds'>,
  item: { id: string; categoryId: number }
) {
  return promotion.itemIds.includes(item.id) || promotion.categoryIds.includes(item.categoryId)
}

/**
 * The best of the running promotions for an item (the lowest price; the
 * first one on a tie), or null when none lowers it. Promotions don't add
 * up: a customer never gets two on the same item.
 */
export function bestPromotion(
  item: { id: string; categoryId: number; price: number },
  running: PromotionRule[]
): PromotedPrice | null {
  let best: PromotedPrice | null = null
  for (const promotion of running) {
    if (promotion.kind !== PromotionKind.PRICE || !coversItem(promotion, item)) continue
    const price = promotedPrice(item.price, promotion)
    if (price >= item.price) continue
    if (!best || price < best.price) {
      best = { promotion: { id: promotion.id, name: promotion.name }, price, listPrice: item.price }
    }
  }
  return best
}

/**
 * When a running promotion stops next: the end of today's hours, the end
 * of its last weekday in a row (all day, Tuesday only: midnight), or the
 * end of its last day, whichever comes first. Null when it has no end
 * (the menu then says nothing about it).
 */
export function promotionEndsAt(
  promotion: Pick<PromotionRule, 'endTime' | 'endsOn' | 'startTime' | 'weekdays'>,
  now: DateTime
) {
  const today = local(now)
  const candidates: DateTime[] = []
  if (!promotion.startTime && promotion.weekdays && promotion.weekdays.length < 7) {
    // All day: it runs until the first day that isn't one of its weekdays.
    let next = today.plus({ days: 1 }).startOf('day')
    while (promotion.weekdays.includes(next.weekday % 7)) next = next.plus({ days: 1 })
    candidates.push(next)
  }
  if (promotion.startTime && promotion.endTime) {
    const [hour, minute] = promotion.endTime.split(':').map(Number)
    const end = today.set({ hour, minute, second: 0, millisecond: 0 })
    // Past midnight and still before it: it ends tomorrow.
    const overnight = promotion.startTime >= promotion.endTime && hhmm(now) >= promotion.startTime
    candidates.push(overnight ? end.plus({ days: 1 }) : end)
  }
  if (promotion.endsOn) {
    // Its last day's hours may go past midnight: they end on the next day.
    const lastDay = DateTime.fromISO(promotion.endsOn, { zone: BUSINESS_TIMEZONE }).plus({
      days: 1,
    })
    const overnight =
      promotion.startTime && promotion.endTime && promotion.startTime >= promotion.endTime
    if (overnight) {
      const [hour, minute] = promotion.endTime!.split(':').map(Number)
      candidates.push(lastDay.set({ hour, minute, second: 0, millisecond: 0 }))
    } else {
      candidates.push(lastDay.startOf('day'))
    }
  }
  if (candidates.length === 0) return null
  return DateTime.min(...candidates)!
}

/** "-20%", "-R$ 2,00" or "Leve 3, pague 2": the badge on the menu. */
export function promotionLabel(
  rule: Pick<PromotionRule, 'discountType' | 'value'> &
    Partial<Pick<PromotionRule, 'kind' | 'buyQuantity' | 'payQuantity'>>
) {
  if (rule.kind === PromotionKind.BUNDLE) {
    return `Leve ${rule.buyQuantity}, pague ${rule.payQuantity}`
  }
  return rule.discountType === DiscountType.PERCENT
    ? `-${String(rule.value).replace('.', ',')}%`
    : `-${rule.value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
}

/** The most units a "Leve N" counts (N). */
export const BUNDLE_MAX = 20

/** A promotion as the managers set it: a value that makes sense, hours and dates in order. */
export function assertPromotionRule(rule: {
  kind?: PromotionKind
  discountType: DiscountType
  value: number
  buyQuantity?: number | null
  payQuantity?: number | null
  startTime: string | null
  endTime: string | null
  startsOn: string | null
  endsOn: string | null
  weekdays: number[] | null
  itemIds: string[]
  categoryIds: number[]
}) {
  if (rule.kind === PromotionKind.BUNDLE) {
    const buy = rule.buyQuantity ?? 0
    const pay = rule.payQuantity ?? 0
    if (!Number.isInteger(buy) || !Number.isInteger(pay) || pay < 1 || buy > BUNDLE_MAX) {
      throw new AppException(
        `Informe quantos o cliente leva (até ${BUNDLE_MAX}) e quantos paga (pelo menos 1).`,
        422,
        'E_INVALID_PROMOTION'
      )
    }
    if (pay >= buy) {
      throw new AppException(
        'O cliente precisa pagar menos unidades do que leva.',
        422,
        'E_INVALID_PROMOTION'
      )
    }
  } else {
    assertDiscountValue(rule)
  }
  if (Boolean(rule.startTime) !== Boolean(rule.endTime)) {
    throw new AppException('Informe o início e o fim do horário.', 422, 'E_INVALID_PROMOTION')
  }
  // An end before the start goes past midnight (22:00–02:00; 00:00 is midnight).
  if (rule.startTime && rule.endTime && rule.startTime === rule.endTime) {
    throw new AppException(
      'O horário da promoção precisa terminar em outra hora, não na mesma em que começa.',
      422,
      'E_INVALID_PROMOTION'
    )
  }
  assertDateRange(rule)
  if (rule.weekdays && rule.weekdays.length === 0) {
    throw new AppException('Escolha pelo menos um dia da semana.', 422, 'E_INVALID_PROMOTION')
  }
  if (rule.itemIds.length === 0 && rule.categoryIds.length === 0) {
    throw new AppException(
      'Escolha os itens ou as categorias da promoção.',
      422,
      'E_INVALID_PROMOTION'
    )
  }
}

/** Shared by promotions and coupons: a percent up to 100, an amount above zero. */
export function assertDiscountValue(rule: { discountType: DiscountType; value: number }) {
  if (rule.value <= 0) {
    throw new AppException('O desconto precisa ser maior que zero.', 422, 'E_INVALID_DISCOUNT')
  }
  if (rule.discountType === DiscountType.PERCENT && rule.value > 100) {
    throw new AppException('A porcentagem vai até 100.', 422, 'E_INVALID_DISCOUNT')
  }
}

export function assertDateRange(rule: { startsOn: string | null; endsOn: string | null }) {
  if (rule.startsOn && rule.endsOn && rule.startsOn > rule.endsOn) {
    throw new AppException(
      'A data de fim precisa ser igual ou depois da de início.',
      422,
      'E_INVALID_DISCOUNT'
    )
  }
}

/**
 * A promotion's or coupon's state on the panel, like the lists' SQL
 * (`#repositories/discount_status`): paused, ended, not started yet, or active.
 */
export function discountStatus(
  rule: {
    pausedAt: DateTime | null
    startsOn: string | null
    endsOn: string | null
    startTime?: string | null
    endTime?: string | null
  },
  now: DateTime
) {
  // A promotion's hours past midnight belong to the day they started: at
  // 01:00 after its last day, a 22:00–02:00 one is still running.
  const day =
    rule.startTime !== undefined && rule.endTime !== undefined
      ? (promotionDay({ startTime: rule.startTime, endTime: rule.endTime }, now) ?? local(now))
      : local(now)
  const today = day.toISODate()!
  if (rule.pausedAt) return 'paused' as const
  if (rule.endsOn && today > rule.endsOn) return 'ended' as const
  if (rule.startsOn && today < rule.startsOn) return 'scheduled' as const
  return 'active' as const
}

/** A line as `applyBundles` reads it: the item, its price as sold and the quantity. */
export type BundleLine = {
  item: { id: string; categoryId: number; price: number }
  /** One unit as sold (a price promotion may have lowered it). */
  unitPrice: number
  quantity: number
}

/** What "Leve N, pague M" did to a line: the promotion and what it took off. */
export type BundleResult = { promotion: { id: string; name: string }; discount: number } | null

const toCents = (value: number) => Math.round(value * 100)

/** What one bundle takes off the lines it covers: the cheapest units of every N go free. */
function bundleOff(rule: PromotionRule, lines: BundleLine[], indexes: number[]) {
  const units = indexes.flatMap((index) =>
    Array.from({ length: lines[index].quantity }, () => ({
      index,
      price: toCents(lines[index].item.price),
    }))
  )
  const groups = Math.floor(units.length / rule.buyQuantity!)
  const free = groups * (rule.buyQuantity! - rule.payQuantity!)
  // The cheapest first; on a tie, the later line (stable, the same answer each time).
  const sorted = [...units].sort((a, b) => a.price - b.price || b.index - a.index)
  const off = new Map<number, number>()
  for (const unit of sorted.slice(0, free))
    off.set(unit.index, (off.get(unit.index) ?? 0) + unit.price)
  return off
}

/** What a price promotion took off a line (in cents): the bundle replaces it. */
const promotedOff = (line: BundleLine) =>
  (toCents(line.item.price) - toCents(line.unitPrice)) * line.quantity

/** A bundle on these lines: what it frees and what it gains over their price promotions. */
function bundleOn(rule: PromotionRule, lines: BundleLine[], indexes: number[]) {
  const off = bundleOff(rule, lines, indexes)
  const total = [...off.values()].reduce((sum, value) => sum + value, 0)
  const replaced = indexes.reduce((sum, index) => sum + promotedOff(lines[index]), 0)
  return { indexes, off, total, gain: total - replaced }
}

/**
 * The lines a bundle takes: those it covers, less the ones with a price
 * promotion that get no free unit, when leaving them out (keeping their own
 * promotion) gives the customer at least as much. Such a line stays only
 * when its units complete a group.
 */
function bundleLines(rule: PromotionRule, lines: BundleLine[], covered: number[]) {
  let best = bundleOn(rule, lines, covered)
  let improved = true
  while (improved) {
    improved = false
    for (const index of best.indexes) {
      if (promotedOff(lines[index]) === 0 || best.off.has(index)) continue
      const without = bundleOn(
        rule,
        lines,
        best.indexes.filter((other) => other !== index)
      )
      if (without.gain >= best.gain) {
        best = without
        improved = true
        break
      }
    }
  }
  return best
}

/**
 * "Leve N, pague M" on an order's lines (ADR 0029): each running bundle
 * counts the units of the items it covers, in any line, and of every N the
 * N − M cheapest go free (the item's list price; add-ons are still paid).
 * Promotions don't add up: a bundle takes its lines only when it gives
 * more than the price promotions on them (a line with one that gets no
 * free unit keeps it, unless it completes a group), and the lines it takes
 * with a promotion go at the list price; bundles are tried from the one
 * that gives the most (a tie: the smaller id, as the web does), and a line
 * belongs to one. `results[i]` for `lines[i]` (null: none, or a line the
 * bundle counted that is sold as it was).
 */
export function applyBundles(lines: BundleLine[], running: PromotionRule[]): BundleResult[] {
  const results: BundleResult[] = lines.map(() => null)
  const bundles = running.filter((rule) => rule.kind === PromotionKind.BUNDLE)
  const taken = new Set<number>()
  while (true) {
    let best: (ReturnType<typeof bundleOn> & { rule: PromotionRule }) | null = null
    for (const rule of bundles) {
      const covered = lines
        .map((line, index) => (!taken.has(index) && coversItem(rule, line.item) ? index : -1))
        .filter((index) => index >= 0)
      if (covered.length === 0) continue
      const option = bundleLines(rule, lines, covered)
      if (option.total <= 0 || option.gain <= 0) continue
      if (
        !best ||
        option.gain > best.gain ||
        (option.gain === best.gain && rule.id < best.rule.id)
      ) {
        best = { ...option, rule }
      }
    }
    if (!best) return results
    for (const index of best.indexes) {
      taken.add(index)
      const discount = (best.off.get(index) ?? 0) / 100
      if (discount === 0 && promotedOff(lines[index]) === 0) continue
      results[index] = { promotion: { id: best.rule.id, name: best.rule.name }, discount }
    }
  }
}
