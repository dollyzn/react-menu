import type WhatsAppAccount from '#models/whatsapp_account'
import type { AppSyncStep } from '#models/whatsapp_account'
import type { whatsappConfig } from '#whatsapp/config'
import { LOGIN_CODE_PREVIEW, loginReply, NOTICES, previewOf, TEMPLATES } from '#whatsapp/templates'

/**
 * What the panel and the menu show of a store's WhatsApp (ADR 0025). Pure:
 * the account and the server's configuration in, the contract's shapes out.
 */

type Account = Pick<
  WhatsAppAccount,
  | 'displayPhoneNumber'
  | 'verifiedName'
  | 'wabaId'
  | 'coexistence'
  | 'appSync'
  | 'appOnboardedAt'
  | 'notifyOrders'
  | 'customerLogin'
  | 'attendantEnabled'
  | 'attendantAi'
  | 'attendantModel'
  | 'brokenAt'
  | 'lastError'
  | 'paymentIssueAt'
  | 'templates'
  | 'templatesCheckedAt'
  | 'createdAt'
  | 'isUsable'
  | 'noticeOn'
  | 'templateApproved'
>

/**
 * What the public menu offers (PublicMenu `whatsapp`): the checkout's
 * "avisos pelo WhatsApp" and the history sign-in ways.
 */
export function publicFeatures(account: Account | null) {
  if (!account?.isUsable) return { notifications: false, login: null }
  return {
    // Offered when at least one notice the store sends can go out.
    notifications:
      account.notifyOrders &&
      NOTICES.some(
        (notice) =>
          account.noticeOn(notice.kind) &&
          (account.templateApproved(notice.name) ||
            Boolean(notice.fallback && account.templateApproved(notice.fallback.name)))
      ),
    login: account.customerLogin
      ? { message: true, code: account.templateApproved(TEMPLATES.LOGIN_CODE) }
      : null,
  }
}

/** A template as the panel shows it: not read from Meta yet means the job is submitting it. */
export function templateState(account: Account, name: string, label: string) {
  const state = account.templates?.[name]
  return {
    name,
    label,
    status: state?.status ?? (account.templatesCheckedAt ? 'MISSING' : 'SUBMITTING'),
    category: state?.category ?? null,
    reason: state?.reason ?? null,
  }
}

/** Each coexistence sync step as the panel shows it. */
export function appSyncState(account: Account) {
  const step = (state: AppSyncStep | undefined) =>
    !state ? ('pending' as const) : state.error ? ('failed' as const) : ('done' as const)
  return {
    contacts: step(account.appSync?.contacts),
    history: step(account.appSync?.history),
    error: account.appSync?.contacts?.error ?? account.appSync?.history?.error ?? null,
  }
}

/** What the panel shows (WhatsAppConnection contract); never the token. */
export function presentConnection(
  account: Account | null,
  config: ReturnType<typeof whatsappConfig>
) {
  return {
    available: config.enabled,
    signup: config.enabled
      ? {
          appId: config.appId,
          configId: config.configId,
          graphVersion: config.graphVersion,
          fake: config.fake,
        }
      : null,
    account: account
      ? {
          displayPhoneNumber: account.displayPhoneNumber,
          verifiedName: account.verifiedName,
          wabaId: account.wabaId,
          coexistence: account.coexistence,
          // Tracked only for onboardings since the sync exists.
          appSync: account.coexistence && account.appOnboardedAt ? appSyncState(account) : null,
          notifyOrders: account.notifyOrders,
          customerLogin: account.customerLogin,
          attendant: {
            // A row just inserted hasn't read the database's defaults back.
            enabled: account.attendantEnabled ?? false,
            ai: account.attendantAi ?? false,
            model: account.attendantModel ?? null,
          },
          broken: Boolean(account.brokenAt),
          lastError: account.lastError,
          paymentIssue: Boolean(account.paymentIssueAt),
          notices: NOTICES.map((notice) => ({
            kind: notice.kind,
            label: notice.label,
            when: notice.when,
            enabled: account.noticeOn(notice.kind),
            template: templateState(account, notice.name, notice.label),
            fallback: notice.fallback
              ? templateState(account, notice.fallback.name, `${notice.label} (sem pergunta)`)
              : null,
            preview: {
              text: previewOf(notice),
              button: notice.button?.text ?? null,
              quickReplies: notice.quickReplies ? [...notice.quickReplies] : [],
            },
          })),
          loginTemplate: templateState(account, TEMPLATES.LOGIN_CODE, 'Código de acesso'),
          // The two ways of the history sign-in, as the customer reads them.
          loginSteps: [
            {
              kind: 'message' as const,
              label: 'Entrar pelo WhatsApp',
              when: 'O cliente manda a mensagem pronta para a loja; a resposta confirma a entrada. Grátis: quem escreveu foi o cliente.',
              template: null,
              preview: { text: loginReply(account.verifiedName ?? 'loja'), button: null },
            },
            {
              kind: 'code' as const,
              label: 'Receber um código',
              when: 'O cliente digita o celular e recebe um código de 6 dígitos (mensagem cobrada).',
              template: templateState(account, TEMPLATES.LOGIN_CODE, 'Código de acesso'),
              preview: { text: LOGIN_CODE_PREVIEW, button: 'Copiar código' },
            },
          ],
          templatesCheckedAt: account.templatesCheckedAt?.toISO() ?? null,
          connectedAt: account.createdAt.toISO()!,
        }
      : null,
  }
}
