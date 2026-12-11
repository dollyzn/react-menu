import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { ok, updated } from '#helpers/api_response'
import Store from '#models/store'
import WhatsAppConversationService from '#services/whatsapp_conversation_service'
import { storeExistValidator, uuidValidator } from '#validators/common'
import { conversationListValidator } from '#validators/whatsapp'

/** The store's WhatsApp conversations with the attendant (ADR 0030). */
@inject()
export default class WhatsAppConversationsController {
  constructor(private conversations: WhatsAppConversationService) {}

  /** The latest 50; `?human=1`: only those a person has now. */
  async index({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const { human } = await conversationListValidator.validate(request.qs())
    return ok(await this.conversations.list(storeId, Boolean(human)))
  }

  async show({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    return ok(await this.conversations.detail(storeId, id))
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
