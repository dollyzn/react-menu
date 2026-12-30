import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import type WhatsAppAccount from '#models/whatsapp_account'
import WhatsAppAccountRepository from '#repositories/whatsapp_account_repository'
import CustomerLoginService from '#services/customer_login_service'
import WhatsAppMessageService from '#services/whatsapp_message_service'
import WhatsAppNoticeService from '#services/whatsapp_notice_service'
import WhatsAppAttendantService from '#services/whatsapp_attendant_service'
import WhatsAppConversationService from '#services/whatsapp_conversation_service'
import { changeOf } from '#attendant/echo'
import type { InboundMessage, WebhookPayload } from '#whatsapp/webhook'

/**
 * Coexistence topics that report the app's sync (logged only);
 * `smb_message_echoes`, the messages the store sent from the app, go to
 * Conversas.
 */
const SYNC_FIELDS = new Set(['history', 'smb_app_state_sync'])

/** The text a customer sent (a typed message, or a button's label). */
function textOf(message: InboundMessage) {
  if (message.type === 'text') return message.text?.body ?? ''
  if (message.type === 'button') return message.button?.text ?? ''
  return ''
}

/**
 * What reaches our override callback (ADR 0025): the `messages` field and
 * the coexistence ones (template and account events go to the app's
 * default callback). Messages the store sent from the WhatsApp Business
 * app (`smb_message_echoes`) join the customer's conversation. Statuses
 * update the messages we sent; inbound messages may carry a login code or
 * ask to follow the customer's order ("Quero acompanhar meu pedido"), else
 * they go to the store's attendant when it has one (ADR 0030).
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
    private attendant: WhatsAppAttendantService,
    private conversations: WhatsAppConversationService,
    private accounts: WhatsAppAccountRepository,
    private notices: WhatsAppNoticeService
  ) {}

  #failed = false

  async handle(payload: WebhookPayload) {
    if (payload.object !== 'whatsapp_business_account') return
    this.#failed = false
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (!change.value) continue
        // The app's sync: nothing to act on, logged so it can be followed in Grafana.
        if (SYNC_FIELDS.has(change.field ?? '')) {
          logger.info(
            { field: change.field, wabaId: entry.id, errors: change.value.errors },
            'WhatsApp coexistence webhook'
          )
          continue
        }
        if (change.field !== 'messages' && change.field !== 'smb_message_echoes') continue
        const phoneNumberId = change.value.metadata?.phone_number_id
        if (!phoneNumberId) continue
        // Another product's number on the same app: not ours.
        const account = await this.accounts.findByPhoneNumberId(phoneNumberId)
        if (!account) continue

        for (const echo of change.value.message_echoes ?? []) {
          await this.safely('message sent from the phone', account, () =>
            this.conversations.echo(account, echo)
          )
        }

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
            // Edited or deleted: the message it names changes, nothing is answered.
            const changed = changeOf(message)
            if (changed) {
              await this.attendant.changedByCustomer(account, changed, message.timestamp)
              return
            }
            // A history sign-in code is answered by the sign-in alone.
            const login = text && (await this.login.receiveMessage(account, message.from, text))
            if (login) return
            // "Quero acompanhar meu pedido": the order notices answer it, not the
            // attendant; a person talking to the customer still sees it.
            if (await this.notices.follow(account, message)) {
              await this.attendant.receiveAnswered(account, message, name)
              return
            }
            await this.attendant.receive(account, message, name)
          })
          // What the store wrote on its phone before this message reached us.
          const from = message.from
          if (from) {
            await this.safely('message sent from the phone', account, () =>
              this.conversations.replayParked(account, from, message.timestamp)
            )
          }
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
