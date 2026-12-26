import type { OrderLineInput } from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import { renameItem } from '#orders/display_name'
import { money } from '#helpers/money'
import { optionPrice, pickPrice } from '#models/option_group'
import type Addon from '#models/addon'
import type Item from '#models/item'
import type OptionGroup from '#models/option_group'
import { applyBundles, bestPromotion, type PromotionRule } from '#discounts/promotions'

/**
 * Pricing an order line from the current menu (rule 6 in AGENTS.md): pure,
 * no database. `OrderService` loads the items (with their add-ons and choice
 * groups, in the menu's order) and what is out of stock, then prices each
 * line here.
 */

export const MAX_QUANTITY_PER_LINE = 50

export type PricingAddon = Pick<Addon, 'id' | 'name' | 'price' | 'isAvailable' | '$extras'>
export type PricingGroup = Pick<
  OptionGroup,
  | 'id'
  | 'name'
  | 'minChoices'
  | 'maxChoices'
  | 'allowRepeat'
  | 'pickPrices'
  | 'replacesInName'
  | 'appendsToName'
> & { options: PricingAddon[] }
export type PricingItem = Pick<Item, 'id' | 'name' | 'price' | 'isAvailable' | 'categoryId'> & {
  addons: PricingAddon[]
  optionGroups: PricingGroup[]
}

/** What is out of stock now (`InventoryService.unavailable`). */
export type Unavailable = { items: Set<string>; addons: Set<string> }

export type PricedLine<I extends PricingItem = PricingItem> = {
  item: I
  /** One unit of the item as sold: its price, or the promotion's (ADR 0029). */
  unitPrice: number
  /** The item's price when a promotion lowered it, or a bundle took the line (null: none). */
  listUnitPrice: number | null
  promotion: { id: string; name: string } | null
  /** What "Leve N, pague M" took off the line (`total` is net of it). */
  promotionDiscount: number
  /** `inName`: `displayName` already says the pick. */
  addons: { id: string; name: string; price: number; groupName: string | null; inName: boolean }[]
  displayName: string | null
  quantity: number
  notes: string | null
  total: number
}

type Picked = { addon: PricingAddon; group: PricingGroup | null }

/**
 * Prices one line: the item must exist and be available, the quantity sane,
 * every pick valid for its group (and each group's minimum and maximum
 * met). Throws the 422 the customer sees. `promotions`: the ones running
 * now for this order (none for a partner's sale); the best one lowers the
 * item's own price, never its add-ons'.
 */
export function priceLine<I extends PricingItem>(
  item: I | undefined,
  line: OrderLineInput,
  unavailable: Unavailable,
  promotions: PromotionRule[] = []
): PricedLine<I> {
  if (!item) throw new AppException('Um dos itens não existe mais no cardápio.', 422)
  if (!item.isAvailable || unavailable.items.has(item.id)) {
    throw new AppException(`${item.name} está indisponível no momento.`, 422, 'E_UNAVAILABLE')
  }
  if (
    !Number.isInteger(line.quantity) ||
    line.quantity < 1 ||
    line.quantity > MAX_QUANTITY_PER_LINE
  ) {
    throw new AppException(`Quantidade inválida para ${item.name}.`, 422)
  }

  // Each pick knows its group: the group sets the price and the label
  // ("Recheio extra: Carne"), and the same add-on may sit in two groups.
  // A group that allows repeats keeps each pick ("Queijo" twice).
  const picks = new Map<string, Picked>()
  const pick = (addon: PricingAddon, group: PricingGroup | null) => {
    const key = `${group?.id ?? ''}:${addon.id}`
    if (!group?.allowRepeat) return picks.set(key, { addon, group })
    let n = 0
    while (picks.has(`${key}#${n}`)) n++
    return picks.set(`${key}#${n}`, { addon, group })
  }
  for (const choice of line.choices ?? []) {
    const group = item.optionGroups.find((candidate) => candidate.id === choice.groupId)
    const addon = group?.options.find((option) => option.id === choice.addonId)
    if (!group || !addon) throw new AppException(`Adicional inválido para ${item.name}.`, 422)
    pick(addon, group)
  }
  const pickedIn = (group: PricingGroup) =>
    [...picks.values()].filter((entry) => entry.group?.id === group.id).length
  for (const addonId of new Set(line.addonIds ?? [])) {
    // Bags saved before `choices` send group options here too, as the
    // groups counted them then: the first group (in the item's order)
    // that offers it and still has room, else a free add-on.
    const offering = item.optionGroups.filter((candidate) =>
      candidate.options.some((option) => option.id === addonId)
    )
    const group =
      offering.find((candidate) => pickedIn(candidate) < candidate.maxChoices) ??
      (item.addons.some((candidate) => candidate.id === addonId) ? undefined : offering[0])
    if (group) {
      pick(
        group.options.find((option) => option.id === addonId)!,
        group
      )
      continue
    }
    const free = item.addons.find((candidate) => candidate.id === addonId)
    if (!free) throw new AppException(`Adicional inválido para ${item.name}.`, 422)
    pick(free, null)
  }

  // Choice groups: each one's minimum and maximum.
  for (const group of item.optionGroups) {
    const picked = pickedIn(group)
    if (picked < group.minChoices || picked > group.maxChoices) {
      const want =
        group.minChoices === group.maxChoices
          ? `${group.minChoices}`
          : picked < group.minChoices
            ? `pelo menos ${group.minChoices}`
            : `até ${group.maxChoices}`
      throw new AppException(
        `${item.name}: escolha ${want} em "${group.name}".`,
        422,
        'E_CHOICE_REQUIRED'
      )
    }
  }

  // Groups priced by pick order: the nth pick (in the order chosen) costs
  // the nth price, whichever option it is.
  const priceOf = new Map<Picked, number>()
  const pickCount = new Map<string, number>()
  for (const entry of picks.values()) {
    if (!entry.group) continue
    const index = pickCount.get(entry.group.id) ?? 0
    pickCount.set(entry.group.id, index + 1)
    priceOf.set(entry, pickPrice(entry.group, index) ?? optionPrice(entry.addon))
  }

  // Saved (and printed) like the menu shows them: groups in the item's
  // order, each one's options in order, then the free add-ons in the order
  // picked. Compared as a pair, so a group's size never matters.
  const rank = ({ addon, group }: Picked) =>
    group
      ? [item.optionGroups.indexOf(group), group.options.indexOf(addon)]
      : [Number.MAX_SAFE_INTEGER, 0]
  const ranked = [...picks.values()].sort((a, b) => {
    const [ga, oa] = rank(a)
    const [gb, ob] = rank(b)
    return ga - gb || oa - ob
  })
  // "Pastel de Frango com Catupiry", "Pastel de Carne (Cortado ao meio)" on the
  // staff screens (see OptionGroup.replacesInName and appendsToName).
  const { displayName, inName } = renameItem(
    item.name,
    // In the saved order, so the same picks always read the same.
    ranked.map(({ addon, group }) => ({
      name: addon.name,
      replaces: group?.replacesInName ?? null,
      appends: group?.appendsToName ?? false,
      group: group?.name,
    }))
  )
  const addons = ranked.map((entry, index) => {
    const { addon, group } = entry
    if (!addon.isAvailable || unavailable.addons.has(addon.id)) {
      throw new AppException(`${addon.name} está indisponível no momento.`, 422, 'E_UNAVAILABLE')
    }
    return {
      id: addon.id,
      name: addon.name,
      price: priceOf.get(entry) ?? addon.price,
      groupName: group?.name ?? null,
      inName: inName[index],
    }
  })

  const promoted = bestPromotion(item, promotions)
  const unitPrice = promoted?.price ?? item.price
  const unitTotal = unitPrice + addons.reduce((sum, addon) => sum + addon.price, 0)
  return {
    item,
    unitPrice,
    listUnitPrice: promoted ? item.price : null,
    promotion: promoted?.promotion ?? null,
    promotionDiscount: 0,
    addons,
    displayName,
    quantity: line.quantity,
    notes: line.notes?.trim() || null,
    total: money(unitTotal * line.quantity),
  }
}

/**
 * "Leve N, pague M" on the priced lines of one order (`applyBundles`): a
 * line a bundle takes is sold at the item's list price (its price
 * promotion gives way) with the free units off its total.
 */
export function withBundles<L extends PricedLine>(priced: L[], promotions: PromotionRule[]): L[] {
  const results = applyBundles(priced, promotions)
  return priced.map((line, index) => {
    const result = results[index]
    if (!result) return line
    const addons = line.addons.reduce((sum, addon) => sum + addon.price, 0)
    return {
      ...line,
      unitPrice: line.item.price,
      listUnitPrice: line.item.price,
      promotion: result.promotion,
      promotionDiscount: result.discount,
      total: money((line.item.price + addons) * line.quantity - result.discount),
    }
  })
}

/** The sum of priced lines, to the cent. */
export function linesTotal(priced: Pick<PricedLine, 'total'>[]) {
  return money(priced.reduce((sum, line) => sum + line.total, 0))
}

/** What the promotions took off the lines (list price − price, per unit, plus the bundles' free units). */
export function promotionSavings(
  priced: Pick<PricedLine, 'unitPrice' | 'listUnitPrice' | 'quantity' | 'promotionDiscount'>[]
) {
  return money(
    priced.reduce(
      (sum, line) =>
        sum +
        line.promotionDiscount +
        (line.listUnitPrice === null ? 0 : (line.listUnitPrice - line.unitPrice) * line.quantity),
      0
    )
  )
}

/** What the stock is checked and consumed against. */
export function stockLines(priced: PricedLine[]) {
  return priced.map((line) => ({
    itemId: line.item.id,
    addonIds: line.addons.map((addon) => addon.id),
    quantity: line.quantity,
    name: line.item.name,
  }))
}
