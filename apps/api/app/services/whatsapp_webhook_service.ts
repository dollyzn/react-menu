import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import WhatsAppAccount from '#models/whatsapp_account'
import CustomerLoginService from '#services/customer_login_service'
import WhatsAppMessageService from '#services/whatsapp_message_service'
import WhatsAppAttendantService from '#services/whatsapp_attendant_service'
import type { InboundMessage, WebhookPayload } from '#whatsapp/webhook'

/**
 * Coexistence topics: `history` and `smb_app_state_sync` report the sync,
 * `smb_message_echoes` are messages the store sent from the app.
 */
const COEXISTENCE_FIELDS = new Set(['history', 'smb_app_state_sync', 'smb_message_echoes'])

/** The text a customer sent (a typed message, or a button's label). */
function textOf(message: InboundMessage) {
  if (message.type === 'text') return message.text?.body ?? ''
  if (message.type === 'button') return message.button?.text ?? ''
  return ''
}

/**
 * What reaches our override callback (ADR 0025): only the `messages` field
 * (template and account events go to the app's default callback). Statuses
 * update the messages we sent; inbound messages may carry a login code,
 * else they go to the store's attendant when it has one (ADR 0030).
 * Every item is handled on its own (one failure never drops the rest); if
 * any failed, `handle` throws so the answer is a 500 and Meta delivers the
 * batch again, which is safe: statuses only move forward, a challenge is
 * verified once and replies are deduplicated.
 */
@inject()
export default class WhatsAppWebhookService {
  constructor(
    private messages: WhatsAppMessageService,
    private login: CustomerLoginService,
    private attendant: WhatsAppAttendantService
  ) {}

  #failed = false

  async handle(payload: WebhookPayload) {
    if (payload.object !== 'whatsapp_business_account') return
    this.#failed = false
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (!change.value) continue
        // Coexistence fields (Messaging account topics, when they reach us):
        // nothing to act on yet, logged so a sync can be followed in Grafana.
        if (COEXISTENCE_FIELDS.has(change.field ?? '')) {
          logger.info(
            { field: change.field, wabaId: entry.id, errors: change.value.errors },
            'WhatsApp coexistence webhook'
          )
          continue
        }
        if (change.field !== 'messages') continue
        const phoneNumberId = change.value.metadata?.phone_number_id
        if (!phoneNumberId) continue
        // Another product's number on the same app: not ours.
        const account = await WhatsAppAccount.findBy('phoneNumberId', phoneNumberId)
        if (!account) continue

        for (const status of change.value.statuses ?? []) {
          await this.safely('status', account, () => this.messages.applyStatus(account, status))
        }
        const contacts = change.value.contacts ?? []
        const messages = change.value.messages ?? []
        // The only contact of a batch from one sender, when its wa_id is written
        // differently (Brazil's ninth digit); never another sender's name.
        const onlyContact =
          contacts.length === 1 && new Set(messages.map((message) => message.from)).size === 1
            ? contacts[0].profile?.name
            : undefined
        for (const message of messages) {
          const text = textOf(message)
          const name =
            contacts.find((contact) => contact.wa_id === message.from)?.profile?.name ?? onlyContact
          await this.safely('inbound message', account, async () => {
            // A history sign-in code is answered by the sign-in alone.
            if (text && (await this.login.receiveMessage(account, message.from, text))) return
            await this.attendant.receive(account, message, name)
          })
        }
      }
    }
    if (this.#failed) throw new Error('Some WhatsApp webhook items failed; Meta will deliver again')
  }

  private async safely(what: string, account: WhatsAppAccount, run: () => Promise<unknown>) {
    try {
      await run()
    } catch (error) {
      this.#failed = true
      logger.error({ err: error, storeId: account.storeId }, `could not handle a WhatsApp ${what}`)
    }
  }
}
