import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { created, messageOnly, ok, updated } from '#helpers/api_response'
import Store from '#models/store'
import WhatsAppConversationService from '#services/whatsapp_conversation_service'
import { storeExistValidator, uuidValidator } from '#validators/common'
import { conversationListValidator, conversationReplyValidator } from '#validators/whatsapp'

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
