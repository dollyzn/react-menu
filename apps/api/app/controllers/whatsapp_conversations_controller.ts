import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { created, messageOnly, ok, updated } from '#helpers/api_response'
import Store from '#models/store'
import WhatsAppConversationService from '#services/whatsapp_conversation_service'
import { storeExistValidator, uuidValidator } from '#validators/common'
import {
  conversationCopilotValidator,
  conversationListValidator,
  conversationMediaValidator,
  conversationReplyValidator,
} from '#validators/whatsapp'

/** The store's WhatsApp conversations with the attendant (ADR 0030): front of house. */
@inject()
export default class WhatsAppConversationsController {
  constructor(private conversations: WhatsAppConversationService) {}

  /** The latest 60 by their last message; `filter` human/unread, `search` by name or phone. */
  async index({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const query = await conversationListValidator.validate(request.qs())
    const { data, meta } = await this.conversations.list(storeId, {
      filter: query.filter ?? (query.human ? 'human' : 'all'),
      search: query.search,
    })
    return ok(data, meta)
  }

  async show({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const store = await Store.findOrFail(storeId)
    return ok(await this.conversations.detail(store, id))
  }

  /** A person answers from the panel: the bot steps aside in this conversation. */
  async reply({ params, request, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const input = await conversationReplyValidator.validate(request.all())
    const store = await Store.findOrFail(storeId)
    const message = await this.conversations.reply(
      store,
      id,
      auth.getUserOrFail(),
      input,
      request.header('idempotency-key') ?? null
    )
    return created(message, 'Mensagem enviada.')
  }

  /**
   * A customer's audio or photo (kept 30 days). Private: the store's
   * session only; served as itself only when it's an audio or a photo.
   */
  async media({ params, response }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const { messageId } = await conversationMediaValidator.validate(params)
    const media = await this.conversations.mediaOf(storeId, id, messageId)
    response.header('Content-Type', media.safe ? media.mimeType : 'application/octet-stream')
    response.header('Content-Disposition', media.safe ? 'inline' : 'attachment')
    response.header('X-Content-Type-Options', 'nosniff')
    response.header('Cache-Control', 'private, max-age=86400, immutable')
    response.header('Content-Length', String(media.bytes.length))
    return response.send(media.bytes)
  }

  /** Pipo reads the conversation for the person answering (summary, next step, replies). */
  async copilot({ params, request, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const input = await conversationCopilotValidator.validate(request.all())
    const store = await Store.findOrFail(storeId)
    return ok(await this.conversations.copilot(store, id, auth.getUserOrFail(), input))
  }

  /** Opened by someone of the store: no longer unread. */
  async seen({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    await this.conversations.seen(storeId, id)
    return messageOnly('Conversa vista.')
  }

  /** A person takes the conversation: the bot keeps quiet. */
  async pause({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    return updated(await this.conversations.pause(storeId, id), 'Atendimento automático pausado.')
  }

  async resume({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    return updated(await this.conversations.resume(storeId, id), 'Atendimento automático de volta.')
  }

  /** Managers: the attendant's models, audios and usage (the settings). */
  async status({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const store = await Store.findOrFail(storeId)
    return ok(await this.conversations.status(store))
  }
}
