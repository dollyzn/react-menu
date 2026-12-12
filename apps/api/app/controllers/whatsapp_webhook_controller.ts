import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import AppException from '#exceptions/app_exception'
import { messageOnly } from '#helpers/api_response'
import WhatsAppWebhookService from '#services/whatsapp_webhook_service'
import { whatsappConfig } from '#whatsapp/config'
import { isValidSignature, type WebhookPayload } from '#whatsapp/webhook'

/**
 * The override callback of every WABA we connect (ADR 0025). Public: Meta
 * proves itself with the verify token (GET) and the app secret's signature
 * (POST).
 */
@inject()
export default class WhatsAppWebhookController {
  constructor(private webhooks: WhatsAppWebhookService) {}

  /** Meta checks the URL before accepting it as a WABA's override. */
  async verify({ request, response }: HttpContext) {
    const query = request.qs()
    const { verifyToken } = whatsappConfig()
    if (
      query['hub.mode'] !== 'subscribe' ||
      !verifyToken ||
      query['hub.verify_token'] !== verifyToken
    ) {
      throw new AppException('Verificação recusada.', 403, 'E_WEBHOOK_VERIFY')
    }
    response.header('Content-Type', 'text/plain; charset=utf-8')
    return String(query['hub.challenge'] ?? '')
  }

  async receive({ request }: HttpContext) {
    const { appSecret } = whatsappConfig()
    const raw = request.raw() ?? ''
    const signature = request.header('x-hub-signature-256')
    if (!appSecret || !isValidSignature(raw, signature, appSecret)) {
      logger.warn(
        refusedWebhook(raw, signature, request),
        'WhatsApp webhook with an invalid signature'
      )
      throw new AppException('Assinatura inválida.', 401, 'E_WEBHOOK_SIGNATURE')
    }
    await this.webhooks.handle(request.body() as WebhookPayload)
    return messageOnly('ok')
  }
}

/**
 * What tells a refused delivery's sender apart, without its content: the
 * WABAs and fields it is about (another app subscribed to our URL shows up
 * with a WABA of ours and no valid signature; a scanner with none).
 */
function refusedWebhook(
  raw: string,
  signature: string | undefined,
  request: HttpContext['request']
) {
  // Anyone can send this: every value is cut short and every list capped.
  const short = (value: unknown) => (typeof value === 'string' ? value.slice(0, 40) : undefined)
  const body = request.body() as WebhookPayload
  const entries = Array.isArray(body.entry) ? body.entry.slice(0, 3) : []
  return {
    signed: Boolean(signature),
    bytes: Buffer.byteLength(raw),
    contentLength: short(request.header('content-length')),
    contentType: short(request.header('content-type')),
    userAgent: short(request.header('user-agent')),
    object: short(body.object),
    entries: entries.map((entry) => {
      const changes = Array.isArray(entry?.changes) ? entry.changes.slice(0, 5) : []
      return {
        id: short(entry?.id),
        fields: changes.map((change) => short(change?.field)),
        statuses: changes
          .flatMap((change) =>
            Array.isArray(change?.value?.statuses) ? change.value.statuses.slice(0, 5) : []
          )
          .slice(0, 10)
          .map((status) => short(status?.status)),
        messages: changes.reduce(
          (sum, change) =>
            sum + (Array.isArray(change?.value?.messages) ? change.value.messages.length : 0),
          0
        ),
      }
    }),
  }
}
