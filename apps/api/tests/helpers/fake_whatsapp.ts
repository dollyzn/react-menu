import app from '@adonisjs/core/services/app'
import type { Group } from '@japa/runner/core'
import type Store from '#models/store'
import WhatsAppAccount, { type TemplateState } from '#models/whatsapp_account'
import WhatsAppClient, {
  MediaTooLargeError,
  type PhoneNumberInfo,
  type SendResult,
  type TemplateInfo,
  WhatsAppApiError,
} from '#whatsapp/client'
import { TEMPLATE_DEFINITIONS, TEMPLATE_LANGUAGE } from '#whatsapp/templates'
import { signBody } from '#whatsapp/webhook'

export const APP_SECRET = 'test-app-secret'
export const VERIFY_TOKEN = 'test-verify-token'
export const PHONE_NUMBER_ID = '106540352242922'
export const WABA_ID = '102290129340398'

/** Meta's Graph API side for tests (ADR 0025): records every call. */
export class FakeGraph extends WhatsAppClient {
  calls: { method: string; args: unknown[] }[] = []
  sent: { to: string; body: Record<string, unknown> }[] = []
  templates: TemplateInfo[] = []
  /** The next send fails with this error (then clears). */
  failNextSend: WhatsAppApiError | null = null
  private wamid = 1

  private record(method: string, ...args: unknown[]) {
    this.calls.push({ method, args })
  }

  called(method: string) {
    return this.calls.filter((call) => call.method === method)
  }

  async exchangeCode(code: string) {
    this.record('exchangeCode', code)
    if (code === 'expired-code-0000') {
      throw new WhatsAppApiError('This authorization code has expired.', 400, 100, 36007)
    }
    return `business-token-${code}`
  }

  async phoneNumber(token: string, phoneNumberId: string): Promise<PhoneNumberInfo> {
    this.record('phoneNumber', token, phoneNumberId)
    return {
      id: phoneNumberId,
      display_phone_number: '+55 11 3333-4444',
      verified_name: 'JJ Pastéis',
      platform_type: 'CLOUD_API',
      is_on_biz_app: this.onBizApp,
    }
  }

  /** WABAs `debug_token` says the token was granted. */
  granted = [WABA_ID]
  /** Numbers of the granted WABA. */
  numbers = [PHONE_NUMBER_ID]
  /** `register` refuses (a number with someone else's PIN). */
  refuseRegister = false
  /** The number is also on the WhatsApp Business app (coexistence). */
  onBizApp: boolean | undefined = false
  /** The next coexistence sync call fails with this error (then clears). */
  failNextSync: WhatsAppApiError | null = null

  async syncAppData(token: string, phoneNumberId: string, syncType: string) {
    this.record('syncAppData', token, phoneNumberId, syncType)
    if (this.failNextSync) {
      const error = this.failNextSync
      this.failNextSync = null
      throw error
    }
    return { request_id: `req-${syncType}` }
  }

  async grantedWabas(token: string) {
    this.record('grantedWabas', token)
    return this.granted
  }

  async phoneNumbers(token: string, wabaId: string) {
    this.record('phoneNumbers', token, wabaId)
    return this.numbers.map((id) => ({ id, display_phone_number: '+55 11 3333-4444' }))
  }

  async registerPhone(token: string, phoneNumberId: string, pin: string) {
    this.record('registerPhone', token, phoneNumberId, pin)
    if (this.refuseRegister) {
      throw new WhatsAppApiError('Two-step verification PIN mismatch', 400, 133005)
    }
  }

  async subscribeApp(token: string, wabaId: string, callbackUrl: string, verifyToken: string) {
    this.record('subscribeApp', token, wabaId, callbackUrl, verifyToken)
  }

  async unsubscribeApp(token: string, wabaId: string) {
    this.record('unsubscribeApp', token, wabaId)
  }

  async listTemplates(token: string, wabaId: string) {
    this.record('listTemplates', token, wabaId)
    return this.templates
  }

  async createTemplate(token: string, wabaId: string, body: Record<string, unknown>) {
    this.record('createTemplate', token, wabaId, body)
    const created = {
      id: `tpl-${this.templates.length + 1}`,
      name: String(body.name),
      language: String(body.language),
      status: 'PENDING',
      category: String(body.category),
    }
    this.templates.push(created)
    return { id: created.id, status: created.status, category: created.category }
  }

  /** Meta approves every template we created. */
  approveAll() {
    for (const template of this.templates) template.status = 'APPROVED'
  }

  async markRead(token: string, phoneNumberId: string, wamid: string, typing = false) {
    this.record('markRead', token, phoneNumberId, wamid, typing)
  }

  /** Media ids the tests "uploaded": their bytes. */
  media = new Map<string, Buffer>()
  /** A media's type (default audio/ogg). */
  mediaTypes = new Map<string, string>()

  /** Files we uploaded to Meta (the menu's picture). */
  uploads: { mimeType: string; filename: string; bytes: Buffer }[] = []

  async uploadMedia(
    token: string,
    phoneNumberId: string,
    file: { bytes: Buffer; mimeType: string; filename: string }
  ) {
    this.record('uploadMedia', token, phoneNumberId, file.filename)
    this.uploads.push(file)
    return `uploaded-${this.uploads.length}`
  }

  async mediaInfo(token: string, mediaId: string) {
    this.record('mediaInfo', token, mediaId)
    if (!this.media.has(mediaId)) throw new WhatsAppApiError('Unknown media', 404, 100)
    return {
      id: mediaId,
      url: `https://lookaside.fbsbx.com/test/${mediaId}`,
      mime_type: this.mediaTypes.get(mediaId) ?? 'audio/ogg',
    }
  }

  async downloadMedia(token: string, url: string, maxBytes: number) {
    this.record('downloadMedia', token, url)
    const bytes = this.media.get(url.split('/').pop() ?? '')
    if (!bytes) throw new WhatsAppApiError('Unknown media', 404, null)
    if (bytes.length > maxBytes) throw new MediaTooLargeError()
    return bytes
  }

  protected async send(
    _token: string,
    _phoneNumberId: string,
    body: Record<string, unknown>
  ): Promise<SendResult> {
    if (this.failNextSend) {
      const error = this.failNextSend
      this.failNextSend = null
      throw error
    }
    this.sent.push({ to: String(body.to), body })
    return { messages: [{ id: `wamid.TEST${this.wamid++}` }] }
  }
}

/** Swaps the Graph client for a FakeGraph for each test of the group. */
export function useFakeGraph(group: Group) {
  const holder: { graph: FakeGraph } = { graph: new FakeGraph() }
  group.each.setup(() => {
    holder.graph = new FakeGraph()
    app.container.swap(WhatsAppClient, () => holder.graph)
    return () => app.container.restore(WhatsAppClient)
  })
  return holder
}

/** A store already connected, with every template approved (or as given). */
export async function connectStore(
  store: Store,
  overrides: Partial<WhatsAppAccount> = {},
  status = 'APPROVED'
) {
  const templates: Record<string, TemplateState> = Object.fromEntries(
    TEMPLATE_DEFINITIONS.map((definition) => [
      definition.name,
      { id: `tpl-${definition.name}`, status, category: definition.category, reason: null },
    ])
  )
  return await WhatsAppAccount.create({
    storeId: store.id,
    wabaId: WABA_ID,
    phoneNumberId: `${PHONE_NUMBER_ID}${Math.floor(Math.random() * 1e6)}`,
    displayPhoneNumber: '+55 11 3333-4444',
    verifiedName: store.name,
    accessToken: 'business-token',
    registerPin: '123456',
    coexistence: false,
    notifyOrders: true,
    customerLogin: true,
    templates,
    ...overrides,
  })
}

/**
 * A webhook body as Meta sends it, signed with the app secret. The test
 * client sends `.json(payload)`, serialized by JSON.stringify like here.
 */
export function webhookBody(
  phoneNumberId: string,
  value: Record<string, unknown>,
  field = 'messages'
) {
  const payload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: WABA_ID,
        changes: [
          {
            field,
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '551133334444', phone_number_id: phoneNumberId },
              ...value,
            },
          },
        ],
      },
    ],
  }
  return { payload, signature: signBody(JSON.stringify(payload), APP_SECRET) }
}

export { TEMPLATE_LANGUAGE }
