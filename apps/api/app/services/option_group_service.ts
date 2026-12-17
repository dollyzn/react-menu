import db from '@adonisjs/lucid/services/db'
import { broadcastMenuChanged } from '#helpers/realtime'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AppException from '#exceptions/app_exception'
import { inject } from '@adonisjs/core'
import { assertGroupRule } from '#catalog/option_groups'
import AddonRepository from '#repositories/addon_repository'
import OptionGroupRepository, {
  type OptionGroupListOptions,
} from '#repositories/option_group_repository'
import OptionGroup from '#models/option_group'

export type OptionGroupInput = {
  name: string
  minChoices: number
  maxChoices: number
  /** The same option may be picked more than once. */
  allowRepeat?: boolean
  /** Price by pick order (see OptionGroup.pickPrices); null/absent = per option. */
  pickPrices?: number[] | null
  /** A word of the item's name the pick replaces on the staff screens (see OptionGroup). */
  replacesInName?: string | null
  /** The pick goes at the end of the item's name on the staff screens (see OptionGroup). */
  appendsToName?: boolean
  /** The options, in display order (the store's add-ons), with their price here. */
  options: { addonId: string; price: number | null }[]
}

/** Choice groups of a store (see OptionGroup). */
@inject()
export default class OptionGroupService {
  constructor(
    private repo: OptionGroupRepository,
    private addons: AddonRepository
  ) {}

  /** Paginated, with how many items use each group (`itemsCount`). */
  async list(storeId: string, options: OptionGroupListOptions = {}) {
    return await this.repo.paginateInStore(storeId, options)
  }

  /**
   * `outer`: the caller's transaction (the assistant creates a group and
   * puts it on items all or nothing); the caller broadcasts after its commit.
   */
  async create(storeId: string, input: OptionGroupInput, outer?: TransactionClientContract) {
    const run = async (trx: TransactionClientContract) => {
      await this.assertValid(storeId, input, trx)
      const group = await OptionGroup.create(
        {
          storeId,
          name: input.name,
          minChoices: input.minChoices,
          maxChoices: input.maxChoices,
          allowRepeat: input.allowRepeat ?? false,
          pickPrices: input.pickPrices ?? null,
          replacesInName: input.replacesInName || null,
          appendsToName: input.appendsToName ?? false,
        },
        { client: trx }
      )
      await this.syncOptions(group, input.options, trx)
      return await this.find(storeId, group.id, trx)
    }
    if (outer) return await run(outer)
    const saved = await db.transaction(run)
    broadcastMenuChanged(storeId)
    return saved
  }

  async update(
    storeId: string,
    id: string,
    input: OptionGroupInput,
    outer?: TransactionClientContract
  ) {
    const run = async (trx: TransactionClientContract) => {
      const group = await this.repo.lockInStore(storeId, id, trx)
      await this.assertValid(storeId, input, trx)
      group.merge({
        name: input.name,
        minChoices: input.minChoices,
        maxChoices: input.maxChoices,
        allowRepeat: input.allowRepeat ?? false,
        pickPrices: input.pickPrices ?? null,
        replacesInName: input.replacesInName || null,
        appendsToName: input.appendsToName ?? false,
      })
      await group.useTransaction(trx).save()
      await this.syncOptions(group, input.options, trx)
      return await this.find(storeId, id, trx)
    }
    if (outer) return await run(outer)
    const saved = await db.transaction(run)
    // Its rule and options change what open menus and the POS offer.
    broadcastMenuChanged(storeId)
    return saved
  }

  async remove(storeId: string, id: string) {
    const group = await this.repo.findInStore(storeId, id)
    await group.delete()
    // Items stop offering it.
    broadcastMenuChanged(storeId)
  }

  /** The same checks as saving (for a preview shown before it is saved). */
  async validate(storeId: string, input: OptionGroupInput) {
    await db.transaction(async (trx) => this.assertValid(storeId, input, trx))
  }

  async find(storeId: string, id: string, trx?: TransactionClientContract) {
    return await this.repo.findInStore(storeId, id, trx)
  }

  /** Only groups of this store, in the given order (for an item). */
  async validIds(storeId: string, ids: string[], trx?: TransactionClientContract) {
    if (ids.length === 0) return []
    const found = await this.repo.idsInStore(storeId, ids, trx)
    if (found.length !== new Set(ids).size) {
      throw new AppException(
        'Um dos grupos de escolha não existe nesta loja.',
        422,
        'E_INVALID_GROUP'
      )
    }
    return ids
  }

  private async assertValid(
    storeId: string,
    input: OptionGroupInput,
    trx: TransactionClientContract
  ) {
    const options = [...new Set(input.options.map((option) => option.addonId))]
    const valid = await this.addons.idsInStore(storeId, options, trx)
    if (valid.length !== options.length) {
      throw new AppException('Use só adicionais desta loja como opções.', 422, 'E_INVALID_GROUP')
    }
    assertGroupRule(input, options.length)
  }

  private async syncOptions(
    group: OptionGroup,
    options: OptionGroupInput['options'],
    trx: TransactionClientContract
  ) {
    await group
      .useTransaction(trx)
      .related('options')
      .sync(
        Object.fromEntries(
          options.map((option, order) => [option.addonId, { order, price: option.price }])
        )
      )
  }
}
