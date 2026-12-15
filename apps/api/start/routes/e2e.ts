import router from '@adonisjs/core/services/router'
import app from '@adonisjs/core/services/app'
import env from '#start/env'
import { e2eCodes } from '#services/two_factor_service'
import { e2eSecureLinks } from '#services/security_alert_service'

/**
 * e2e only (E2E_TEST_HOOKS): the e2e run has no mail worker, so it reads the
 * last sign-in code (and "Não foi você?" link) sent to an e-mail here. Never registered otherwise, and
 * the app refuses to boot with it in production.
 */
export default function e2eRoutes() {
  if (!env.get('E2E_TEST_HOOKS')) return
  if (app.inProduction) throw new Error('E2E_TEST_HOOKS must never be enabled in production')
  router
    .get('/__e2e/two-factor-code', ({ request, response }) => {
      const code = e2eCodes.get(String(request.input('email', '')).toLowerCase())
      return code ? { code } : response.notFound({ error: 'No code sent to this e-mail' })
    })
    .as('e2e.twoFactorCode')

  // The "Não foi você?" link of the last new-sign-in alert sent to an e-mail (ADR 0028).
  router
    .get('/__e2e/secure-account-link', ({ request, response }) => {
      const url = e2eSecureLinks.get(String(request.input('email', '')).toLowerCase())
      return url ? { url } : response.notFound({ error: 'No alert sent to this e-mail' })
    })
    .as('e2e.secureAccountLink')

  // WhatsApp (ADR 0025, fake client): the last login code sent to a phone,
  // and a customer's message reaching the store's number.
  router
    .get('/__e2e/whatsapp/login-code', async ({ request, response }) => {
      const { default: FakeWhatsAppClient } = await import('#whatsapp/fake_client')
      const phone = String(request.input('phone', '')).replace(/\D/g, '')
      const sent = [...FakeWhatsAppClient.sent]
        .reverse()
        .find((message) => message.to === phone && message.body.type === 'template')
      const template = sent?.body.template as
        { components?: { parameters?: { text?: string }[] }[] } | undefined
      const code = template?.components?.[0]?.parameters?.[0]?.text
      return code ? { code } : response.notFound({ error: 'No code sent to this phone' })
    })
    .as('e2e.whatsappLoginCode')
  router
    .post('/__e2e/whatsapp/inbound', async ({ request, response }) => {
      const { default: Store } = await import('#models/store')
      const { default: WhatsAppAccount } = await import('#models/whatsapp_account')
      const { default: CustomerLoginService } = await import('#services/customer_login_service')
      const store = await Store.findByOrFail('slug', String(request.input('slug', '')))
      const account = await WhatsAppAccount.findBy('storeId', store.id)
      if (!account) return response.notFound({ error: 'The store has no WhatsApp' })
      const login = await app.container.make(CustomerLoginService)
      const from = String(request.input('from', ''))
      const text = String(request.input('text', ''))
      const matched = await login.receiveMessage(account, from, text)
      if (matched) return { matched }
      // The attendant (ADR 0030): no worker in the e2e run, so the turn runs here.
      const { default: WhatsAppAttendantService } =
        await import('#services/whatsapp_attendant_service')
      const attendant = await app.container.make(WhatsAppAttendantService)
      const button = request.input('button') as { id: string; title: string } | undefined
      const audio = request.input('audio') as string | undefined
      const message = {
        from,
        id: `wamid.e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        timestamp: String(Math.floor(Date.now() / 1000)),
        ...(button
          ? { type: 'interactive', interactive: { type: 'button_reply', button_reply: button } }
          : audio
            ? { type: 'audio', audio: { id: encodeURIComponent(audio), voice: true } }
            : { type: 'text', text: { body: text } }),
      }
      // "Quero acompanhar meu pedido": the order notices take it (ADR 0025), as the webhook does.
      const { default: WhatsAppNoticeService } = await import('#services/whatsapp_notice_service')
      const notices = await app.container.make(WhatsAppNoticeService)
      if (await notices.follow(account, message)) return { matched: false, followed: true }
      const conversation = await attendant.receive(
        account,
        message,
        String(request.input('name', 'Cliente E2E'))
      )
      if (conversation) await attendant.runTurn(store.id, conversation.id)
      return { matched: false, conversationId: conversation?.id ?? null }
    })
    .as('e2e.whatsappInbound')

  // The attendant's last messages to a phone (ADR 0030), oldest first.
  router
    .get('/__e2e/whatsapp/sent', async ({ request }) => {
      const { default: FakeWhatsAppClient } = await import('#whatsapp/fake_client')
      const phone = String(request.input('phone', '')).replace(/\D/g, '')
      return { messages: FakeWhatsAppClient.sent.filter((message) => message.to === phone) }
    })
    .as('e2e.whatsappSent')
}
