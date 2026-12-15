import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import type { Infer } from '@vinejs/vine/types'
import type {
  AssistantWhatsAppStatus,
  WhatsAppNoticeKind,
  WhatsAppTemplateStatus,
} from '@react-menu/contracts'
import WhatsAppAccountRepository from '#repositories/whatsapp_account_repository'
import WhatsAppAccountService from '#services/whatsapp_account_service'
import WhatsAppMessageService from '#services/whatsapp_message_service'
import WhatsAppConversationRepository from '#repositories/whatsapp_conversation_repository'
import { NOTICE_KINDS } from '#whatsapp/templates'
import {
  type ToolDefinition,
  CHANGED_SINCE,
  managers,
  noInput,
  object,
  ToolError,
} from '#assistant/tools/shared'

/**
 * The store's WhatsApp (ADR 0025): how the connection is, which notices go
 * out and how the last messages went; turning notices and the history
 * sign-in on or off. Managers only, like the WhatsApp tab.
 */

const NOT_CONNECTED = 'Esta loja não tem WhatsApp conectado. Um gerente conecta em Loja › WhatsApp.'

/** The connection as the tab shows it, or a ToolError when there is none. */
async function connectionOf(storeId: string) {
  const accounts = await app.container.make(WhatsAppAccountService)
  const account = await accounts.forStore(storeId)
  const shown = accounts.present(account)
  if (!shown.account) {
    throw new ToolError(
      shown.available ? NOT_CONNECTED : 'O WhatsApp não está disponível neste servidor.'
    )
  }
  return { accounts, account: account!, shown: shown.account }
}

type Settings = {
  notifyOrders: boolean
  customerLogin: boolean
  attendantEnabled: boolean
  attendantAi: boolean
  notices: Record<WhatsAppNoticeKind, boolean>
}

const settingsOf = (shown: Awaited<ReturnType<typeof connectionOf>>['shown']): Settings => ({
  notifyOrders: shown.notifyOrders,
  customerLogin: shown.customerLogin,
  attendantEnabled: shown.attendant.enabled,
  attendantAi: shown.attendant.ai,
  notices: Object.fromEntries(
    shown.notices.map((notice) => [notice.kind, notice.enabled])
  ) as Record<WhatsAppNoticeKind, boolean>,
})

const sameSettings = (a: Settings, b: Settings) =>
  a.notifyOrders === b.notifyOrders &&
  a.customerLogin === b.customerLogin &&
  a.attendantEnabled === b.attendantEnabled &&
  a.attendantAi === b.attendantAi &&
  NOTICE_KINDS.every((kind) => a.notices[kind] === b.notices[kind])

/**
 * The template a notice goes with: its own, or, while that one waits for
 * Meta, its approved plain `fallback` ("recebido" without the question).
 */
function sendingTemplate(notice: {
  template: { status: string; reason: string | null }
  fallback: { status: string; reason: string | null } | null
}) {
  return notice.template.status !== 'APPROVED' && notice.fallback?.status === 'APPROVED'
    ? notice.fallback
    : notice.template
}

export const whatsappStatus: ToolDefinition = {
  name: 'whatsapp_status',
  description:
    'O WhatsApp da loja: o número conectado, se há problema (token que parou de funcionar, pagamento recusado pela Meta), se os avisos de pedido, a entrada pelo WhatsApp ("Histórico pelo WhatsApp") e o atendimento automático (com ou sem IA, e quantas conversas esperam uma pessoa) estão ligados, cada aviso (recebido, em preparo, pronto, entregue, cancelado) com a análise do modelo pela Meta, quantas mensagens saíram hoje por situação e as últimas falhas.',
  inputSchema: object({}),
  validate: (input) => noInput.validate(input),
  roles: managers,
  async run(_input, ctx): Promise<AssistantWhatsAppStatus> {
    const { shown } = await connectionOf(ctx.store.id)
    const log = await app.container.make(WhatsAppMessageService)
    const { today, messages } = await log.recent(ctx.store.id)
    const counts = await new WhatsAppConversationRepository().countsInStore(ctx.store.id)
    return {
      number: shown.displayPhoneNumber,
      name: shown.verifiedName,
      coexistence: shown.coexistence,
      broken: shown.broken,
      lastError: shown.lastError,
      paymentIssue: shown.paymentIssue,
      notifyOrders: shown.notifyOrders,
      customerLogin: shown.customerLogin,
      attendant: {
        enabled: shown.attendant.enabled,
        ai: shown.attendant.ai,
        waitingForPerson: counts.waiting,
      },
      notices: shown.notices.map((notice) => {
        const template = sendingTemplate(notice)
        return {
          kind: notice.kind,
          label: notice.label,
          when: notice.when,
          enabled: notice.enabled,
          template: template.status as WhatsAppTemplateStatus,
          reason: template.reason,
        }
      }),
      loginTemplate: {
        status: shown.loginTemplate.status as WhatsAppTemplateStatus,
        reason: shown.loginTemplate.reason,
      },
      today,
      // The last failures among the recent messages (never the phone).
      failures: messages
        .filter((message) => message.status === 'failed')
        .slice(0, 5)
        .map((message) => ({
          kind: message.kind,
          errorTitle: message.errorTitle,
          orderNumber: message.orderNumber,
          customerName: message.customerName,
          at: message.createdAt,
        })),
    }
  },
}

const updateWhatsAppSettingsInput = vine.create(
  vine.object({
    notifyOrders: vine.boolean().optional(),
    customerLogin: vine.boolean().optional(),
    attendantEnabled: vine.boolean().optional(),
    attendantAi: vine.boolean().optional(),
    notices: vine
      .object(Object.fromEntries(NOTICE_KINDS.map((kind) => [kind, vine.boolean().optional()])))
      .optional(),
  })
)
type UpdateInput = Infer<typeof updateWhatsAppSettingsInput>

/** The settings after the change (what isn't named stays). */
function changed(current: Settings, input: UpdateInput): Settings {
  const notices = { ...current.notices }
  for (const kind of NOTICE_KINDS) {
    const on = input.notices?.[kind]
    if (typeof on === 'boolean') notices[kind] = on
  }
  return {
    notifyOrders: input.notifyOrders ?? current.notifyOrders,
    customerLogin: input.customerLogin ?? current.customerLogin,
    attendantEnabled: input.attendantEnabled ?? current.attendantEnabled,
    attendantAi: input.attendantAi ?? current.attendantAi,
    notices,
  }
}

export const updateWhatsAppSettings: ToolDefinition = {
  name: 'update_whatsapp_settings',
  description:
    'Liga ou desliga, no WhatsApp da loja: notifyOrders (todos os avisos de pedido aos clientes que pediram), customerLogin (o cliente entrar no histórico pelo WhatsApp), attendantEnabled (o atendimento automático que responde os clientes), attendantAi (a IA nesse atendimento, com o modelo do assistente da loja) e cada aviso em notices (received, preparing, ready, completed, cancelled: true liga, false desliga). Mande só o que muda. Um aviso cujo modelo a Meta ainda não aprovou só sai depois da aprovação. Pede aprovação.',
  inputSchema: object({
    notifyOrders: { type: 'boolean' },
    customerLogin: { type: 'boolean' },
    attendantEnabled: { type: 'boolean' },
    attendantAi: { type: 'boolean' },
    notices: object(Object.fromEntries(NOTICE_KINDS.map((kind) => [kind, { type: 'boolean' }]))),
  }),
  validate: (input) => updateWhatsAppSettingsInput.validate(input),
  roles: managers,
  approval: {
    async preview(input: UpdateInput, ctx, toolCallId) {
      const { shown } = await connectionOf(ctx.store.id)
      const before = settingsOf(shown)
      const after = changed(before, input)
      const rows: {
        key:
          'notifyOrders' | 'customerLogin' | 'attendantEnabled' | 'attendantAi' | WhatsAppNoticeKind
        label: string
        before: boolean
        after: boolean
        note: string | null
      }[] = []
      if (before.notifyOrders !== after.notifyOrders) {
        rows.push({
          key: 'notifyOrders',
          label: 'Avisos de pedido',
          before: before.notifyOrders,
          after: after.notifyOrders,
          note: null,
        })
      }
      if (before.customerLogin !== after.customerLogin) {
        rows.push({
          key: 'customerLogin',
          label: 'Histórico pelo WhatsApp',
          before: before.customerLogin,
          after: after.customerLogin,
          note: null,
        })
      }
      if (before.attendantEnabled !== after.attendantEnabled) {
        rows.push({
          key: 'attendantEnabled',
          label: 'Atendimento automático',
          before: before.attendantEnabled,
          after: after.attendantEnabled,
          note: null,
        })
      }
      if (before.attendantAi !== after.attendantAi) {
        rows.push({
          key: 'attendantAi',
          label: 'IA no atendimento',
          before: before.attendantAi,
          after: after.attendantAi,
          note:
            after.attendantAi && !ctx.store.assistantEnabled
              ? 'A loja ainda não tem um modelo do assistente: o atendimento segue só com respostas prontas.'
              : after.attendantAi && !after.attendantEnabled
                ? 'O atendimento automático está desligado: a IA só responde quando ele for ligado.'
                : null,
        })
      }
      for (const notice of shown.notices) {
        if (before.notices[notice.kind] === after.notices[notice.kind]) continue
        rows.push({
          key: notice.kind,
          label: notice.label,
          before: before.notices[notice.kind],
          after: after.notices[notice.kind],
          note:
            after.notices[notice.kind] && sendingTemplate(notice).status !== 'APPROVED'
              ? 'O modelo ainda não foi aprovado pela Meta: o aviso só sai depois.'
              : after.notices[notice.kind] && !after.notifyOrders
                ? 'Os avisos de pedido estão desligados: este só sai quando forem ligados.'
                : null,
        })
      }
      if (rows.length === 0) throw new ToolError('Nada muda: o WhatsApp já está assim.')
      return {
        preview: { kind: 'whatsapp_settings', toolCallId, rows },
        state: { before, after },
      }
    },
    async apply(_input: UpdateInput, ctx, state: { before: Settings; after: Settings } | null) {
      if (!state) throw new ToolError(CHANGED_SINCE)
      const accounts = await app.container.make(WhatsAppAccountService)
      const repo = await app.container.make(WhatsAppAccountRepository)
      // Compared and saved under the row's lock, which the tab's saves take
      // too (`updateSettings`): one waits for the other.
      await db.transaction(async (trx) => {
        const account = await repo.lockInStore(ctx.store.id, trx)
        const shown = accounts.present(account).account
        if (!account || !shown) throw new ToolError(NOT_CONNECTED)
        // Changed in the tab since the card was shown: propose again.
        if (!sameSettings(settingsOf(shown), state.before)) throw new ToolError(CHANGED_SINCE)
        // Only what the card changes.
        const notices = Object.fromEntries(
          NOTICE_KINDS.filter(
            (kind) => state.before.notices[kind] !== state.after.notices[kind]
          ).map((kind) => [kind, state.after.notices[kind]])
        )
        await accounts.updateSettings(
          ctx.store.id,
          {
            ...(state.before.notifyOrders !== state.after.notifyOrders && {
              notifyOrders: state.after.notifyOrders,
            }),
            ...(state.before.customerLogin !== state.after.customerLogin && {
              customerLogin: state.after.customerLogin,
            }),
            ...(state.before.attendantEnabled !== state.after.attendantEnabled && {
              attendantEnabled: state.after.attendantEnabled,
            }),
            ...(state.before.attendantAi !== state.after.attendantAi && {
              attendantAi: state.after.attendantAi,
            }),
            notices,
          },
          trx
        )
      })
      return state.after
    },
  },
}
