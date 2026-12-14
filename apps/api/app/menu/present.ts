import type { DateTime } from 'luxon'
import type Addon from '#models/addon'
import type Category from '#models/category'
import type Item from '#models/item'
import { optionPrice } from '#models/option_group'
import { isNewItem } from '#menu/badges'
import { groupFillable } from '#menu/availability'
import PromotionKind from '#enums/promotion_kind'
import {
  bestPromotion,
  coversItem,
  promotionEndsAt,
  promotionLabel,
  type PromotionRule,
} from '#discounts/promotions'

/**
 * The public menu's categories as customers see them, without I/O: what is
 * on sale given the stock, each choice group's prices and the badges.
 * Unit-tested in `tests/unit/menu_present.spec.ts`.
 */

/** Units the stock still makes per item and add-on id (absent: no limit). */
export type StockLeft = { items: Map<string, number>; addons: Map<string, number> }

export type MenuContext = {
  left: StockLeft
  /** Today's best sellers (`popularToday`). */
  popular: Set<string>
  /** When the store's menu opened (`openingMenuAt`), for "Novo". */
  openedAt: DateTime | null
  now: DateTime
  /** Items to keep (a partner's POS sells only some); categories left empty go. */
  include?: (item: Item) => boolean
  /** Promotions running now (ADR 0029); none on a partner's POS. */
  promotions?: PromotionRule[]
}

/** The best running promotion on an item: its price now, the one before and the badge. */
function promotionOf(item: Item, context: MenuContext) {
  const promoted = bestPromotion(item, context.promotions ?? [])
  if (!promoted) return null
  const rule = context.promotions!.find((candidate) => candidate.id === promoted.promotion.id)!
  return {
    price: promoted.price,
    listPrice: promoted.listPrice,
    promotion: {
      name: rule.name,
      label: promotionLabel(rule),
      /** When it stops next (today's hours or its last day); null: no end. */
      endsAt: promotionEndsAt(rule, context.now)?.toISO() ?? null,
    },
  }
}

/**
 * The "Leve N, pague M" running on an item (ADR 0029): the badge, and what
 * the bag and the POS need to work out the free units as the order will.
 */
function bundlesOf(item: Item, context: MenuContext) {
  return (context.promotions ?? [])
    .filter((rule) => rule.kind === PromotionKind.BUNDLE && coversItem(rule, item))
    .map((rule) => ({
      id: rule.id,
      name: rule.name,
      buyQuantity: rule.buyQuantity!,
      payQuantity: rule.payQuantity!,
      label: promotionLabel(rule),
      endsAt: promotionEndsAt(rule, context.now)?.toISO() ?? null,
    }))
}

/** An add-on as an option: on sale only while switched on and not out of stock. */
export function presentOption(addon: Addon, left: StockLeft) {
  const stockLeft = left.addons.get(addon.id) ?? null
  return {
    id: addon.id,
    name: addon.name,
    description: addon.description,
    price: addon.price,
    photoUrl: addon.photoUrl,
    photoBlur: addon.photoBlur,
    isAvailable: addon.isAvailable && stockLeft !== 0,
    stockLeft,
  }
}

export function presentItem(item: Item, context: MenuContext) {
  const optionGroups = item.optionGroups.map((group) => ({
    id: group.id,
    name: group.name,
    minChoices: group.minChoices,
    maxChoices: group.maxChoices,
    allowRepeat: group.allowRepeat,
    pickPrices: group.pickPrices?.length ? group.pickPrices.map(Number) : null,
    // The group's price for each option (null there = the add-on's own).
    options: group.options.map((option) => ({
      ...presentOption(option, context.left),
      price: optionPrice(option),
    })),
  }))
  // A required group without enough options left makes the item unorderable
  // (with repeats, one option's stock may fill several picks).
  const groupsOk = optionGroups.every(groupFillable)
  const stockLeft = context.left.items.get(item.id) ?? null
  const promoted = promotionOf(item, context)
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    /** What it costs now: with a promotion, its price (the order is priced the same way). */
    price: promoted?.price ?? item.price,
    /** The price before the promotion (null: none running). */
    listPrice: promoted?.listPrice ?? null,
    promotion: promoted?.promotion ?? null,
    /** "Leve N, pague M" running on it (worked out on the whole order). */
    bundles: bundlesOf(item, context),
    photoUrl: item.photoUrl,
    photoBlur: item.photoBlur,
    isAvailable: item.isAvailable && stockLeft !== 0 && groupsOk,
    stockLeft,
    popularToday: context.popular.has(item.id),
    isNew: context.openedAt !== null && isNewItem(item.createdAt, context.openedAt, context.now),
    addons: item.addons.map((addon) => presentOption(addon, context.left)),
    optionGroups,
  }
}

export function presentCategories(categories: Category[], context: MenuContext) {
  const include = context.include ?? (() => true)
  return categories
    .map((category) => ({ category, items: category.items.filter(include) }))
    .filter(({ items }) => items.length > 0)
    .map(({ category, items }) => ({
      id: category.id,
      name: category.name,
      description: category.description,
      items: items.map((item) => presentItem(item, context)),
    }))
}
