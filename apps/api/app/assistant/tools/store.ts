import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import type { AssistantStoreStatus } from '@react-menu/contracts'
import StoreStatus from '#enums/store_status'
import StoreService from '#services/store_service'
import { type ToolDefinition, everyone, managers, noInput, object } from '#assistant/tools/shared'

/** The store: open or closed, and the pickup time. */

export const storeStatus: ToolDefinition = {
  name: 'store_status',
  description:
    'Situação da loja agora: se está aberta para pedidos online, o status manual (open, closed, maintenance), se segue o horário de funcionamento, até quando fica aberta ou quando abre, e o tempo de retirada.',
  inputSchema: object({}),
  validate: (input) => noInput.validate(input),
  roles: everyone,
  async run(_input, ctx): Promise<AssistantStoreStatus> {
    await ctx.store.refresh()
    return {
      status: ctx.store.status,
      isOpen: ctx.store.isOpen,
      closesAt: ctx.store.closesAt,
      opensAt: ctx.store.opensAt,
      scheduleEnabled: ctx.store.scheduleEnabled,
      pickupEtaMinutes: ctx.store.pickupEtaMinutes,
    }
  },
}

const setStoreStatusInput = vine.create(
  vine.object({
    status: vine.enum([StoreStatus.OPEN, StoreStatus.CLOSED, StoreStatus.MAINTENANCE]),
  })
)

export const setStoreStatus: ToolDefinition = {
  name: 'set_store_status',
  description:
    'Abre ou fecha a loja para pedidos online agora (open, closed, ou maintenance para "em manutenção"). Com horário de funcionamento ligado, "closed" fecha até o fim do horário atual e depois a loja volta a seguir o horário; "open" volta a seguir o horário. O PDV continua funcionando. Pede aprovação.',
  inputSchema: object({ status: { type: 'string', enum: ['open', 'closed', 'maintenance'] } }, [
    'status',
  ]),
  validate: (input) => setStoreStatusInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof setStoreStatusInput>, ctx, toolCallId) {
      await ctx.store.refresh()
      return {
        preview: {
          kind: 'store_status',
          toolCallId,
          before: { status: ctx.store.status, isOpen: ctx.store.isOpen },
          status: input.status,
          scheduleEnabled: ctx.store.scheduleEnabled,
        },
        state: null,
      }
    },
    async apply(input: Infer<typeof setStoreStatusInput>, ctx) {
      const stores = await app.container.make(StoreService)
      const store = await stores.updateStatus(ctx.store.id, input.status, ctx.user)
      return {
        status: store.status,
        isOpen: store.isOpen,
        closesAt: store.closesAt,
        opensAt: store.opensAt,
      }
    },
  },
}

const pickupTimeInput = vine.create(
  vine.object({ minutes: vine.number().withoutDecimals().min(1).max(240) })
)

export const setPickupTime: ToolDefinition = {
  name: 'set_pickup_time',
  description:
    'Muda o tempo de retirada que a loja mostra aos clientes (em minutos, ex.: 25 num dia cheio). Também é o tempo que marca um pedido como atrasado. Pede aprovação.',
  inputSchema: object({ minutes: { type: 'integer', description: 'De 1 a 240.' } }, ['minutes']),
  validate: (input) => pickupTimeInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: Infer<typeof pickupTimeInput>, ctx, toolCallId) {
      return {
        preview: {
          kind: 'pickup_time',
          toolCallId,
          before: ctx.store.pickupEtaMinutes,
          after: input.minutes,
        },
        state: null,
      }
    },
    async apply(input: Infer<typeof pickupTimeInput>, ctx) {
      const stores = await app.container.make(StoreService)
      await stores.update(ctx.store.id, { pickupEtaMinutes: input.minutes })
      return { pickupEtaMinutes: input.minutes }
    },
  },
}
