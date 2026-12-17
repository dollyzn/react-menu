import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import type { JSONSchema7 } from 'ai'
import type { AssistantGroupRule, AssistantOptionGroups } from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import { broadcastMenuChanged } from '#helpers/realtime'
import type Addon from '#models/addon'
import type Item from '#models/item'
import { optionPrice } from '#models/option_group'
import type OptionGroup from '#models/option_group'
import AddonRepository from '#repositories/addon_repository'
import ItemRepository from '#repositories/item_repository'
import OptionGroupRepository from '#repositories/option_group_repository'
import StoreRepository from '#repositories/store_repository'
import OptionGroupService from '#services/option_group_service'
import ItemService from '#services/item_service'
import AddonService from '#services/addon_service'
import {
  CHANGED_SINCE,
  type ToolDefinition,
  ToolError,
  managers,
  money,
  object,
  sameName,
  staleAsChanged,
} from '#assistant/tools/shared'

/** Choice groups and add-ons ("Escolha o queijo", "Recheio extra"), and which items offer them. */

/** A group loaded with its options, as the cards show it. */
function ruleOf(group: OptionGroup): AssistantGroupRule {
  return {
    name: group.name,
    minChoices: group.minChoices,
    maxChoices: group.maxChoices,
    replacesInName: group.replacesInName,
    appendsToName: group.appendsToName,
    options: group.options.map((option) => ({ name: option.name, price: optionPrice(option) })),
  }
}

/**
 * How the group renames items, with the model's changes: turning one way on
 * turns the other off (a pick goes in one place of the name), and an empty
 * word clears it.
 */
function nameRule(
  current: { replacesInName: string | null; appendsToName: boolean },
  input: { replacesInName?: string | null; appendsToName?: boolean }
) {
  const word = input.replacesInName === undefined ? undefined : input.replacesInName?.trim() || null
  if (input.appendsToName === true && word === undefined) {
    return { replacesInName: null, appendsToName: true }
  }
  if (word && input.appendsToName === undefined) {
    return { replacesInName: word, appendsToName: false }
  }
  return {
    replacesInName: word === undefined ? current.replacesInName : word,
    appendsToName: input.appendsToName ?? current.appendsToName,
  }
}

const NAME_RULE_FIELDS: Record<string, JSONSchema7> = {
  replacesInName: {
    type: ['string', 'null'],
    description:
      'Opcional: palavra do nome do item que a escolha troca na cozinha e nos pedidos (ex.: "Queijo": "Pastel de Frango com Queijo" + Catupiry = "Pastel de Frango com Catupiry"). "" ou null tira.',
  },
  appendsToName: {
    type: 'boolean',
    description:
      'Opcional: a escolha entra no fim do nome do item na cozinha e nos pedidos, entre parênteses (ex.: "Pastel de Carne (Cortado ao meio)"). Ligar tira a palavra trocada; os dois não andam juntos.',
  },
}

async function groupsInStore(storeId: string, ids: string[]) {
  const repo = await app.container.make(OptionGroupRepository)
  const rows = await repo.findManyInStore(storeId, ids)
  if (rows.length !== new Set(ids).size) {
    throw new ToolError('Um dos grupos de escolha não existe nesta loja. Consulte option_groups.')
  }
  return rows
}

async function addonsInStore(storeId: string, ids: string[]) {
  const repo = await app.container.make(AddonRepository)
  const rows = await repo.findManyInStore(storeId, ids)
  if (rows.length !== new Set(ids).size) {
    throw new ToolError('Um dos adicionais não existe nesta loja. Consulte option_groups.')
  }
  return rows
}

/** The items with their groups and add-ons, in the order of `ids`; with `trx`, locked until it ends. */
async function itemsInStore(storeId: string, ids: string[], trx?: TransactionClientContract) {
  const repo = await app.container.make(ItemRepository)
  const rows = await repo.findManyWithExtrasInStore(storeId, ids, trx)
  if (rows.length !== new Set(ids).size) {
    throw new ToolError('Um dos itens não existe nesta loja. Consulte menu_items.')
  }
  return ids.map((id) => rows.find((row) => row.id === id)!)
}

/** A group as saved (rule and options with their prices here), to see whether it changed. */
const groupSnapshot = (group: OptionGroup) =>
  JSON.stringify({
    name: group.name,
    min: group.minChoices,
    max: group.maxChoices,
    repeat: group.allowRepeat,
    picks: group.pickPrices,
    replaces: group.replacesInName,
    appends: group.appendsToName,
    options: group.options.map((option) => [option.id, option.$extras.pivot_price ?? null]),
  })

/** The service's own checks before a card is shown, as the model's error. */
async function validGroup(storeId: string, input: Parameters<OptionGroupService['validate']>[1]) {
  try {
    const service = await app.container.make(OptionGroupService)
    await service.validate(storeId, input)
  } catch (error) {
    if (error instanceof AppException) throw new ToolError(error.message)
    throw error
  }
}

/** Who offers each group: how many items, and the first names. */
async function itemsOfGroups(storeId: string, groupIds: string[]) {
  const repo = await app.container.make(OptionGroupRepository)
  const names = await repo.itemNamesInStore(storeId, groupIds)
  return (groupId: string) => {
    const items = names.get(groupId) ?? []
    return { count: items.length, names: items.slice(0, 12) }
  }
}

/** A group's options as OptionGroupService takes them (price null = the add-on's own). */
const optionsInput = (group: OptionGroup) =>
  group.options.map((option) => {
    const price = option.$extras.pivot_price ?? null
    return { addonId: option.id, price: price === null ? null : Number(price) }
  })

const optionGroupsInput = vine.create(
  vine.object({ search: vine.string().trim().maxLength(80).optional() })
)

export const optionGroups: ToolDefinition = {
  name: 'option_groups',
  description:
    'Grupos de escolha da loja (ex.: "Escolha o queijo", "Recheio extra", "Opcionais"): regra (mínimo 0 = opcional, mínimo 1+ = obrigatório; máximo), opções com preço e quais itens usam cada um; e todos os adicionais da loja (com ids). Use antes de editar um grupo, criar outro ou mudar os grupos/adicionais de um item. Um grupo é compartilhado: mudar a regra muda em todos os itens que o usam.',
  inputSchema: object({
    search: { type: 'string', description: 'Opcional: trecho do nome do grupo.' },
  }),
  validate: (input) => optionGroupsInput.validate(input),
  roles: managers,
  async run(input: Infer<typeof optionGroupsInput>, ctx): Promise<AssistantOptionGroups> {
    const repo = await app.container.make(OptionGroupRepository)
    const addonRepo = await app.container.make(AddonRepository)
    const groups = await repo.searchInStore(ctx.store.id, input.search, 40)
    const itemsOf = await itemsOfGroups(
      ctx.store.id,
      groups.map((group) => group.id)
    )
    const addons = await addonRepo.allInStore(ctx.store.id, { limit: 150 })
    return {
      groups: groups.map((group) => ({
        id: group.id,
        name: group.name,
        minChoices: group.minChoices,
        maxChoices: group.maxChoices,
        allowRepeat: group.allowRepeat,
        pickPrices: group.pickPrices,
        replacesInName: group.replacesInName,
        appendsToName: group.appendsToName,
        options: group.options.map((option) => ({
          addonId: option.id,
          name: option.name,
          price: optionPrice(option),
        })),
        items: itemsOf(group.id),
      })),
      addons: addons.map((addon) => ({ id: addon.id, name: addon.name, price: addon.price })),
    }
  },
}

const createAddonsInput = vine.create(
  vine.object({
    addons: vine
      .array(
        vine.object({
          name: vine.string().trim().minLength(1).maxLength(120),
          price: vine.number().min(0).max(99999.99),
          description: vine.string().trim().maxLength(300).optional(),
        })
      )
      .minLength(1)
      .maxLength(30),
  })
)

/** The store's add-on of this name and price, if any (the same name may differ in price: "Escarola" filling and mini flavor). */
const existingAddon = (addons: Addon[], draft: { name: string; price: number }) =>
  addons.find((addon) => sameName(addon.name, draft.name) && addon.price === money(draft.price))

export const createAddons: ToolDefinition = {
  name: 'create_addons',
  description:
    'Cadastra adicionais da loja (as opções que os grupos de escolha e os itens oferecem: um sabor, um recheio extra, "Cortado ao meio"), com preço (0 = sem custo) e descrição curta opcional. Um adicional com o mesmo nome e preço já cadastrado é reaproveitado, não duplicado. Entram à venda e sem receita (não baixam estoque; a receita se cadastra em Estoque). Devolve os ids para usar em create_option_group, update_option_group ou update_item_extras. Pede aprovação.',
  inputSchema: object(
    {
      addons: {
        type: 'array',
        items: object(
          {
            name: { type: 'string' },
            price: { type: 'number', description: 'Preço em reais; 0 = sem custo.' },
            description: { type: 'string', description: 'Opcional, curta.' },
          },
          ['name', 'price']
        ),
      },
    },
    ['addons']
  ),
  validate: async (input) => {
    const data = await createAddonsInput.validate(input)
    const names = data.addons.map(
      (addon) => `${addon.name.toLocaleLowerCase('pt-BR')}:${money(addon.price)}`
    )
    if (new Set(names).size !== names.length)
      throw new ToolError('Há adicionais repetidos na lista.')
    return data
  },
  roles: managers,
  approval: {
    async preview(input: Infer<typeof createAddonsInput>, ctx, toolCallId) {
      const repo = await app.container.make(AddonRepository)
      const addons = await repo.allInStore(ctx.store.id)
      return {
        preview: {
          kind: 'create_addons',
          toolCallId,
          addons: input.addons.map((draft) => ({
            name: draft.name,
            price: money(draft.price),
            description: draft.description ?? null,
            existed: Boolean(existingAddon(addons, draft)),
          })),
        },
        state: null,
      }
    },
    async apply(input: Infer<typeof createAddonsInput>, ctx) {
      // Already there (a repeated approval, or the same name and price): used as is.
      const repo = await app.container.make(AddonRepository)
      const stores = await app.container.make(StoreRepository)
      const created = await db.transaction(async (trx) => {
        await stores.lock(ctx.store.id, trx)
        const addons = await repo.allInStore(ctx.store.id, {}, trx)
        const result: { id: string; name: string; price: number; existed: boolean }[] = []
        for (const draft of input.addons) {
          const found = existingAddon(addons, draft)
          if (found) {
            result.push({ id: found.id, name: found.name, price: found.price, existed: true })
            continue
          }
          const addon = await repo.create(
            {
              storeId: ctx.store.id,
              name: draft.name,
              price: money(draft.price),
              description: draft.description ?? null,
            },
            trx
          )
          addons.push(addon)
          result.push({ id: addon.id, name: addon.name, price: addon.price, existed: false })
        }
        return result
      })
      // Not on any menu yet (an item or a group offers it): nothing to broadcast.
      return { addons: created }
    },
  },
}

const updateAddonsInput = vine.create(
  vine.object({
    changes: vine
      .array(
        vine.object({
          addonId: vine.string().uuid(),
          name: vine.string().trim().minLength(1).maxLength(120).optional(),
          description: vine.string().trim().maxLength(300).nullable().optional(),
          price: vine.number().min(0).max(99999.99).optional(),
          isAvailable: vine.boolean().optional(),
        })
      )
      .minLength(1)
      .maxLength(50)
      .distinct('addonId'),
    summary: vine.string().trim().minLength(1).maxLength(160),
  })
)

export const updateAddons: ToolDefinition = {
  name: 'update_addons',
  description:
    'Altera adicionais que já existem, vários num cartão só: nome, descrição (null apaga), preço (0 = sem custo) e se está à venda (isAvailable). Um adicional é compartilhado: a mudança vale em todos os grupos de escolha e itens que o usam. O preço do adicional não muda o preço que um grupo definiu para ele (o preço no grupo, que se muda com update_option_group). Pegue os ids com option_groups, menu_items ou recipes. Pede aprovação.',
  inputSchema: object(
    {
      changes: {
        type: 'array',
        items: object(
          {
            addonId: { type: 'string', format: 'uuid' },
            name: { type: 'string', description: 'Opcional: novo nome.' },
            description: {
              type: ['string', 'null'],
              description: 'Opcional: nova descrição (até 300 caracteres); null apaga.',
            },
            price: { type: 'number', description: 'Opcional: novo preço em reais; 0 = sem custo.' },
            isAvailable: {
              type: 'boolean',
              description: 'Opcional: false tira de venda, true volta a vender.',
            },
          },
          ['addonId']
        ),
      },
      summary: {
        type: 'string',
        description: 'Uma linha dizendo o que muda ("Sabores mini: 1 mini pastel cada").',
      },
    },
    ['changes', 'summary']
  ),
  validate: async (input) => {
    const data = await updateAddonsInput.validate(input)
    const empty = data.changes.find(
      (change) =>
        change.name === undefined &&
        change.description === undefined &&
        change.price === undefined &&
        change.isAvailable === undefined
    )
    if (empty) throw new ToolError('Diga o que muda em cada adicional.')
    return data
  },
  roles: managers,
  approval: {
    async preview(input: Infer<typeof updateAddonsInput>, ctx, toolCallId) {
      const addons = await addonsInStore(
        ctx.store.id,
        input.changes.map((change) => change.addonId)
      )
      const byId = new Map(addons.map((addon) => [addon.id, addon]))
      const rows = input.changes.map((change) => {
        const addon = byId.get(change.addonId)!
        return {
          addonId: addon.id,
          name: addon.name,
          before: {
            name: addon.name,
            description: addon.description || null,
            price: addon.price,
            isAvailable: addon.isAvailable,
          },
          after: {
            name: change.name ?? addon.name,
            description:
              change.description === undefined
                ? addon.description || null
                : change.description || null,
            price: change.price === undefined ? addon.price : money(change.price),
            isAvailable: change.isAvailable ?? addon.isAvailable,
          },
        }
      })
      return {
        preview: { kind: 'update_addons', toolCallId, summary: input.summary, rows },
        // What the card read: refused if an add-on changed since.
        state: addons.map((addon) => ({ id: addon.id, updatedAt: addon.updatedAt.toISO() })),
      }
    },
    async apply(
      input: Infer<typeof updateAddonsInput>,
      ctx,
      state: { id: string; updatedAt: string }[] | null
    ) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const seen = new Map(state.map((row) => [row.id, row.updatedAt]))
      const service = await app.container.make(AddonService)
      // All or nothing, rows locked; menu.changed after the commit (the service).
      const updated = await staleAsChanged(() =>
        service.bulkUpdateForStore(
          ctx.store.id,
          input.changes.map((change) => ({
            id: change.addonId,
            updatedAt: seen.get(change.addonId) ?? '',
            name: change.name,
            description: change.description === undefined ? undefined : change.description || null,
            price: change.price === undefined ? undefined : money(change.price),
            isAvailable: change.isAvailable,
          }))
        )
      )
      // What was saved: rows already at these values aren't counted.
      return { updated }
    },
  },
}

const optionInput = vine.object({
  addonId: vine.string().uuid(),
  price: vine.number().min(0).max(99999.99).nullable().optional(),
})

const updateOptionGroupInput = vine.create(
  vine.object({
    groupId: vine.string().uuid(),
    name: vine.string().trim().minLength(1).maxLength(120).optional(),
    minChoices: vine.number().withoutDecimals().min(0).max(20).optional(),
    maxChoices: vine.number().withoutDecimals().min(1).max(20).optional(),
    replacesInName: vine.string().trim().maxLength(40).nullable().optional(),
    appendsToName: vine.boolean().optional(),
    addOptions: vine.array(optionInput).maxLength(40).optional(),
    removeOptions: vine.array(vine.string().uuid()).maxLength(40).optional(),
  })
)

/** The group's input for OptionGroupService with the changes applied. */
function changedGroup(group: OptionGroup, input: Infer<typeof updateOptionGroupInput>) {
  const removed = new Set(input.removeOptions ?? [])
  const kept = optionsInput(group).filter((option) => !removed.has(option.addonId))
  const added = (input.addOptions ?? [])
    .filter((option) => !kept.some((row) => row.addonId === option.addonId))
    .map((option) => ({ addonId: option.addonId, price: option.price ?? null }))
  return {
    name: input.name ?? group.name,
    minChoices: input.minChoices ?? group.minChoices,
    maxChoices: input.maxChoices ?? group.maxChoices,
    allowRepeat: group.allowRepeat,
    pickPrices: group.pickPrices,
    ...nameRule(group, input),
    options: [...kept, ...added],
  }
}

export const updateOptionGroup: ToolDefinition = {
  name: 'update_option_group',
  description:
    'Edita um grupo de escolha: nome, mínimo (0 = opcional, 1+ = obrigatório), máximo, como a escolha muda o nome do item na cozinha (replacesInName ou appendsToName), opções que entram (addOptions: adicionais da loja, com preço no grupo opcional; sem preço = o do adicional) ou saem (removeOptions). Vale para TODOS os itens que usam o grupo: se a pessoa quer mudar só para alguns itens, use create_option_group com copyFrom. Pegue os ids com option_groups. Pede aprovação.',
  inputSchema: object(
    {
      groupId: { type: 'string', format: 'uuid' },
      name: { type: 'string', description: 'Opcional: novo nome.' },
      minChoices: { type: 'integer', description: 'Opcional: mínimo de escolhas (0 = opcional).' },
      maxChoices: { type: 'integer', description: 'Opcional: máximo de escolhas.' },
      ...NAME_RULE_FIELDS,
      addOptions: {
        type: 'array',
        items: object(
          {
            addonId: { type: 'string', format: 'uuid' },
            price: { type: ['number', 'null'], description: 'Opcional: preço neste grupo.' },
          },
          ['addonId']
        ),
      },
      removeOptions: { type: 'array', items: { type: 'string', format: 'uuid' } },
    },
    ['groupId']
  ),
  validate: (input) => updateOptionGroupInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof updateOptionGroupInput>, ctx, toolCallId) {
      const [group] = await groupsInStore(ctx.store.id, [input.groupId])
      await addonsInStore(
        ctx.store.id,
        (input.addOptions ?? []).map((option) => option.addonId)
      )
      const next = changedGroup(group, input)
      await validGroup(ctx.store.id, next)
      const addons = await addonsInStore(
        ctx.store.id,
        next.options.map((option) => option.addonId)
      )
      const itemsOf = await itemsOfGroups(ctx.store.id, [group.id])
      return {
        preview: {
          kind: 'option_group',
          toolCallId,
          items: itemsOf(group.id),
          before: ruleOf(group),
          after: {
            name: next.name,
            minChoices: next.minChoices,
            maxChoices: next.maxChoices,
            replacesInName: next.replacesInName,
            appendsToName: next.appendsToName,
            options: next.options.map((option) => {
              const addon = addons.find((row) => row.id === option.addonId)!
              return { name: addon.name, price: option.price ?? addon.price }
            }),
          },
        },
        // What the card showed: applied as is, and only over the group it read.
        state: { before: groupSnapshot(group), next },
      }
    },
    async apply(
      input: Infer<typeof updateOptionGroupInput>,
      ctx,
      state: { before: string; next: ReturnType<typeof changedGroup> } | null
    ) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const repo = await app.container.make(OptionGroupRepository)
      const service = await app.container.make(OptionGroupService)
      // Compared under the group's lock: a save on the panel waits, or is seen here.
      const saved = await db.transaction(async (trx) => {
        const group = await repo.lockInStore(ctx.store.id, input.groupId, trx)
        if (groupSnapshot(group) !== state.before) throw new ToolError(CHANGED_SINCE)
        return await service.update(ctx.store.id, group.id, state.next, trx)
      })
      broadcastMenuChanged(ctx.store.id)
      return {
        name: saved.name,
        minChoices: saved.minChoices,
        maxChoices: saved.maxChoices,
        options: saved.options.length,
      }
    },
  },
}

type NewGroupState = {
  data: Awaited<ReturnType<typeof newGroup>>['data']
  items: { id: string; groups: string[] }[]
}

const createOptionGroupInput = vine.create(
  vine.object({
    name: vine.string().trim().minLength(1).maxLength(120),
    minChoices: vine.number().withoutDecimals().min(0).max(20),
    maxChoices: vine.number().withoutDecimals().min(1).max(20),
    copyFrom: vine.string().uuid().optional(),
    replacesInName: vine.string().trim().maxLength(40).nullable().optional(),
    appendsToName: vine.boolean().optional(),
    options: vine.array(optionInput).maxLength(40).optional(),
    itemIds: vine.array(vine.string().uuid()).maxLength(80).distinct().optional(),
    replaceGroupId: vine.string().uuid().optional(),
  })
)

/** The new group's input: copied (options, prices, name word) or from scratch. */
async function newGroup(storeId: string, input: Infer<typeof createOptionGroupInput>) {
  const [source] = input.copyFrom ? await groupsInStore(storeId, [input.copyFrom]) : []
  // An empty list (models fill optional arrays) copies the source's options too.
  const options = input.options?.length
    ? input.options.map((option) => ({ addonId: option.addonId, price: option.price ?? null }))
    : source && optionsInput(source)
  if (!options?.length)
    throw new ToolError('Diga as opções do grupo (options) ou copie um (copyFrom).')
  const data = {
    name: input.name,
    minChoices: input.minChoices,
    maxChoices: input.maxChoices,
    allowRepeat: source?.allowRepeat ?? false,
    // More prices by pick than picks allowed: only the first ones count.
    pickPrices: source?.pickPrices?.slice(0, input.maxChoices) ?? null,
    ...nameRule(
      {
        replacesInName: source?.replacesInName ?? null,
        appendsToName: source?.appendsToName ?? false,
      },
      input
    ),
    options,
  }
  await validGroup(storeId, data)
  return { source, data }
}

export const createOptionGroup: ToolDefinition = {
  name: 'create_option_group',
  description:
    'Cria um grupo de escolha e, opcionalmente, já o coloca em itens. copyFrom copia as opções, os preços e o resto de um grupo existente (ex.: uma versão opcional de "Escolha o queijo" só para os pastéis Premium: copyFrom = o grupo, minChoices 0, itemIds = os Premium, replaceGroupId = o grupo original, que sai desses itens e continua nos outros). Sem copyFrom, informe options (adicionais da loja; se a opção ainda não existe como adicional, peça para cadastrar em Cardápio › Adicionais antes). Para a escolha aparecer no nome do item na cozinha (ex.: "Cortar ao meio?" com a opção "Cortado ao meio" vira "Pastel de Carne (Cortado ao meio)"), use appendsToName; para trocar uma palavra, replacesInName. Pede aprovação.',
  inputSchema: object(
    {
      name: { type: 'string' },
      minChoices: { type: 'integer', description: '0 = opcional.' },
      maxChoices: { type: 'integer' },
      copyFrom: { type: 'string', format: 'uuid', description: 'Opcional: grupo a copiar.' },
      ...NAME_RULE_FIELDS,
      options: {
        type: 'array',
        description: 'Opcional se copyFrom: as opções (adicionais da loja).',
        items: object(
          {
            addonId: { type: 'string', format: 'uuid' },
            price: { type: ['number', 'null'], description: 'Opcional: preço neste grupo.' },
          },
          ['addonId']
        ),
      },
      itemIds: {
        type: 'array',
        items: { type: 'string', format: 'uuid' },
        description: 'Opcional: itens que passam a oferecer o grupo.',
      },
      replaceGroupId: {
        type: 'string',
        format: 'uuid',
        description: 'Opcional: grupo que o novo substitui nesses itens (na mesma posição).',
      },
    },
    ['name', 'minChoices', 'maxChoices']
  ),
  validate: (input) => createOptionGroupInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof createOptionGroupInput>, ctx, toolCallId) {
      const { source, data } = await newGroup(ctx.store.id, input)
      const addons = await addonsInStore(
        ctx.store.id,
        data.options.map((option) => option.addonId)
      )
      const items = await itemsInStore(ctx.store.id, input.itemIds ?? [])
      const [replaced] = input.replaceGroupId
        ? await groupsInStore(ctx.store.id, [input.replaceGroupId])
        : []
      return {
        preview: {
          kind: 'new_option_group',
          toolCallId,
          group: {
            name: data.name,
            minChoices: data.minChoices,
            maxChoices: data.maxChoices,
            replacesInName: data.replacesInName,
            appendsToName: data.appendsToName,
            options: data.options.map((option) => {
              const addon = addons.find((row) => row.id === option.addonId)!
              return { name: addon.name, price: option.price ?? addon.price }
            }),
          },
          copyOf: source?.name ?? null,
          items: items.map((item) => item.name),
          replaces: replaced?.name ?? null,
        },
        // What the card showed: the group as is, and each item's groups as read.
        state: {
          data,
          items: items.map((item) => ({
            id: item.id,
            groups: item.optionGroups.map((row) => row.id),
          })),
        },
      }
    },
    async apply(input: Infer<typeof createOptionGroupInput>, ctx, state: NewGroupState | null) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const service = await app.container.make(OptionGroupService)
      const itemService = await app.container.make(ItemService)
      // All or nothing: the group and every item that takes it.
      const group = await db.transaction(async (trx) => {
        const items = await itemsInStore(
          ctx.store.id,
          state.items.map((row) => row.id),
          trx
        )
        for (const item of items) {
          const read = state.items.find((row) => row.id === item.id)!.groups
          if (JSON.stringify(item.optionGroups.map((row) => row.id)) !== JSON.stringify(read)) {
            throw new ToolError(CHANGED_SINCE)
          }
        }
        const created = await service.create(ctx.store.id, state.data, trx)
        for (const item of items) {
          const current = item.optionGroups.map((row) => row.id)
          const at = input.replaceGroupId ? current.indexOf(input.replaceGroupId) : -1
          const next = at >= 0 ? current.toSpliced(at, 1, created.id) : [...current, created.id]
          await itemService.update(
            ctx.store.id,
            item.id,
            { optionGroupIds: [...new Set(next)] },
            trx
          )
        }
        return created
      })
      broadcastMenuChanged(ctx.store.id)
      return { id: group.id, name: group.name, items: state.items.length }
    },
  },
}

const itemExtrasInput = vine.create(
  vine.object({
    itemIds: vine.array(vine.string().uuid()).minLength(1).maxLength(50).distinct(),
    addGroupIds: vine.array(vine.string().uuid()).maxLength(10).optional(),
    removeGroupIds: vine.array(vine.string().uuid()).maxLength(10).optional(),
    addAddonIds: vine.array(vine.string().uuid()).maxLength(30).optional(),
    removeAddonIds: vine.array(vine.string().uuid()).maxLength(30).optional(),
  })
)

type Extras = { groups: string[]; addons: string[] }

/** An item's groups and add-ons now (ids, in order). */
const extrasOf = (item: Item): Extras => ({
  groups: item.optionGroups.map((row) => row.id),
  addons: item.addons.map((row) => row.id),
})

/** Same groups and add-ons, in the same order (saved state comes back from jsonb with its keys reordered). */
const sameExtras = (a: Extras, b: Extras) =>
  a.groups.join() === b.groups.join() && a.addons.join() === b.addons.join()

/** Each item's groups and add-ons after the change (ids, in order). */
function extrasAfter(item: Item, input: Infer<typeof itemExtrasInput>) {
  const dropGroups = new Set(input.removeGroupIds ?? [])
  const dropAddons = new Set(input.removeAddonIds ?? [])
  const groups = item.optionGroups.map((row) => row.id).filter((id) => !dropGroups.has(id))
  const addons = item.addons.map((row) => row.id).filter((id) => !dropAddons.has(id))
  return {
    groups: [...new Set([...groups, ...(input.addGroupIds ?? [])])],
    addons: [...new Set([...addons, ...(input.addAddonIds ?? [])])],
  }
}

export const updateItemExtras: ToolDefinition = {
  name: 'update_item_extras',
  description:
    'Coloca ou tira grupos de escolha (addGroupIds/removeGroupIds) e adicionais avulsos (addAddonIds/removeAddonIds) de itens do cardápio (ex.: o grupo "Opcionais" com orégano e alho nas tirinhas). Prefira o grupo quando as opções já formam um; adicionais avulsos são os extras com preço próprio fora de grupos. Pegue os ids com menu_items e option_groups. Pede aprovação.',
  inputSchema: object(
    {
      itemIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
      addGroupIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
      removeGroupIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
      addAddonIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
      removeAddonIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
    },
    ['itemIds']
  ),
  validate: async (input) => {
    const data = await itemExtrasInput.validate(input)
    const changes = [data.addGroupIds, data.removeGroupIds, data.addAddonIds, data.removeAddonIds]
    if (!changes.some((list) => list?.length)) {
      throw new ToolError('Diga os grupos ou adicionais que entram ou saem.')
    }
    return data
  },
  roles: managers,
  approval: {
    async preview(input: Infer<typeof itemExtrasInput>, ctx, toolCallId) {
      const items = await itemsInStore(ctx.store.id, input.itemIds)
      const groups = await groupsInStore(ctx.store.id, [
        ...new Set([
          ...(input.addGroupIds ?? []),
          ...items.flatMap((item) => item.optionGroups.map((row) => row.id)),
        ]),
      ])
      const addons = await addonsInStore(ctx.store.id, [
        ...new Set([
          ...(input.addAddonIds ?? []),
          ...items.flatMap((item) => item.addons.map((row) => row.id)),
        ]),
      ])
      const groupName = (id: string) => groups.find((row) => row.id === id)!.name
      const state = items.map((item) => ({
        id: item.id,
        before: extrasOf(item),
        after: extrasAfter(item, input),
      }))
      const addonName = (id: string) => addons.find((row) => row.id === id)!.name
      return {
        preview: {
          kind: 'item_extras',
          toolCallId,
          rows: items.map((item) => {
            const after = extrasAfter(item, input)
            return {
              name: item.name,
              groups: {
                before: item.optionGroups.map((row) => row.name),
                after: after.groups.map(groupName),
              },
              addons: {
                before: item.addons.map((row) => row.name),
                after: after.addons.map(addonName),
              },
            }
          }),
        },
        // What the card showed: applied as is, only over what it read.
        state,
      }
    },
    async apply(
      input: Infer<typeof itemExtrasInput>,
      ctx,
      state: { id: string; before: Extras; after: Extras }[] | null
    ) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const service = await app.container.make(ItemService)
      await db.transaction(async (trx) => {
        const items = await itemsInStore(ctx.store.id, input.itemIds, trx)
        for (const item of items) {
          const row = state.find((saved) => saved.id === item.id)
          if (!row || !sameExtras(extrasOf(item), row.before)) {
            throw new ToolError(CHANGED_SINCE)
          }
        }
        for (const row of state) {
          await service.update(
            ctx.store.id,
            row.id,
            { optionGroupIds: row.after.groups, addonIds: row.after.addons },
            trx
          )
        }
      })
      broadcastMenuChanged(ctx.store.id)
      return { items: state.length }
    },
  },
}
