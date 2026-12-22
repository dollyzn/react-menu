import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import type { DateTime } from 'luxon'
import type { Infer } from '@vinejs/vine/types'
import type { AssistantStoreStatus } from '@react-menu/contracts'
import StoreStatus from '#enums/store_status'
import {
  type Schedule,
  changeSchedule,
  sameSchedule,
  scheduleOf,
  sortedHours,
} from '#helpers/opening_hours'
import StoreRepository from '#repositories/store_repository'
import StoreService from '#services/store_service'
import {
  CHANGED_SINCE,
  type ToolDefinition,
  ToolError,
  everyone,
  managers,
  noInput,
  object,
} from '#assistant/tools/shared'

/** The store: open or closed, its opening hours and the pickup time. */

export const storeStatus: ToolDefinition = {
  name: 'store_status',
  description:
    'Situação da loja agora: se está aberta para pedidos online, o status manual (open, closed, maintenance), se segue o horário de funcionamento, o horário de cada dia da semana (openingHours, day 0 = domingo … 6 = sábado), até quando fica aberta ou quando abre, e o tempo de retirada. Leia antes de mudar o horário.',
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
      openingHours: sortedHours(ctx.store.openingHours ?? []),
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

const time = vine.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

const openingHoursInput = vine.create(
  vine.object({
    scheduleEnabled: vine.boolean().optional(),
    days: vine
      .array(
        vine.object({
          day: vine.number().withoutDecimals().min(0).max(6),
          intervals: vine.array(vine.object({ opens: time, closes: time })).maxLength(3),
        })
      )
      .maxLength(7)
      .optional(),
  })
)

type OpeningHoursInput = Infer<typeof openingHoursInput>

/**
 * How the store was opened or closed by hand: the status and a "Fechar
 * agora" in force. Changed since the card, the change is proposed again
 * (turning the schedule on or off decides the status anew).
 */
const manualStateOf = (store: { status: string; closedUntil: DateTime | null }) =>
  `${store.status} ${store.closedUntil?.toISO() ?? ''}`

export const setOpeningHours: ToolDefinition = {
  name: 'set_opening_hours',
  description:
    'Muda o horário de funcionamento da loja (quando o cardápio online recebe pedidos; o PDV não depende dele). Em days, mande só os dias que mudam, cada um com TODOS os seus horários depois da mudança (até 3 por dia, HH:mm; fechamento antes da abertura passa da meia-noite, ex.: 18:00 às 02:00; o dia todo = 00:00 às 23:59; intervals vazio = fechado nesse dia). Os outros dias ficam como estão. scheduleEnabled liga (a loja abre e fecha sozinha pelo horário) ou desliga (abre e fecha à mão). Leia o horário atual com store_status antes. Pede aprovação.',
  inputSchema: object({
    scheduleEnabled: {
      type: 'boolean',
      description: 'Opcional: true segue o horário, false abre e fecha à mão.',
    },
    days: {
      type: 'array',
      description: 'Opcional: só os dias que mudam.',
      items: object(
        {
          day: { type: 'integer', description: '0 = domingo … 6 = sábado.' },
          intervals: {
            type: 'array',
            description: 'Os horários do dia depois da mudança; vazio = fechado.',
            items: object({ opens: { type: 'string' }, closes: { type: 'string' } }, [
              'opens',
              'closes',
            ]),
          },
        },
        ['day', 'intervals']
      ),
    },
  }),
  validate: (input) => openingHoursInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: OpeningHoursInput, ctx, toolCallId) {
      await ctx.store.refresh()
      const before = scheduleOf(ctx.store)
      const change = changeSchedule(before, input)
      if ('error' in change) throw new ToolError(change.error)
      return {
        preview: {
          kind: 'opening_hours',
          toolCallId,
          days: change.days,
          schedule: change.schedule,
          // Hours saved with the schedule off change nothing yet.
          scheduleEnabled: change.after.scheduleEnabled,
          maintenance: ctx.store.status === StoreStatus.MAINTENANCE,
        },
        state: { before, after: change.after, manual: manualStateOf(ctx.store) },
      }
    },
    async apply(
      _input: OpeningHoursInput,
      ctx,
      state: { before: Schedule; after: Schedule; manual: string } | null
    ) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const stores = await app.container.make(StoreService)
      const repo = await app.container.make(StoreRepository)
      const store = await db.transaction(async (trx) => {
        // Compared under the store's lock, which the panel's save takes too.
        await repo.lock(ctx.store.id, trx)
        const current = await repo.requireById(ctx.store.id, trx)
        // Hours, the switch, or opened/closed by hand since the card: propose again.
        if (
          !sameSchedule(scheduleOf(current), state.before) ||
          manualStateOf(current) !== state.manual
        ) {
          throw new ToolError(CHANGED_SINCE)
        }
        return await stores.updateHours(ctx.store.id, state.after, { trx, keepClosure: true })
      })
      return {
        scheduleEnabled: store.scheduleEnabled,
        openingHours: sortedHours(store.openingHours ?? []),
        isOpen: store.isOpen,
        closesAt: store.closesAt,
        opensAt: store.opensAt,
      }
    },
  },
}
