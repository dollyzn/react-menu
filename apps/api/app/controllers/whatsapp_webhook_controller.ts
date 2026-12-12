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
  let about: { object?: unknown; entries?: unknown } = {}
  try {
    const body = JSON.parse(raw) as WebhookPayload
    about = {
      object: body.object,
      entries: (body.entry ?? []).slice(0, 5).map((entry) => ({
        id: entry.id,
        fields: (entry.changes ?? []).map((change) => change.field),
        statuses: (entry.changes ?? []).flatMap((change) =>
          (change.value?.statuses ?? []).map((status) => status.status)
        ),
        messages: (entry.changes ?? []).reduce(
          (sum, change) => sum + (change.value?.messages?.length ?? 0),
          0
        ),
      })),
    }
  } catch {
    // Not JSON: the sizes below say enough.
  }
  return {
    signed: Boolean(signature),
    bytes: Buffer.byteLength(raw),
    contentLength: request.header('content-length'),
    contentType: request.header('content-type'),
    userAgent: request.header('user-agent'),
    ...about,
  }
}
