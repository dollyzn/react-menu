import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { messageOnly, ok } from '#helpers/api_response'
import Store from '#models/store'
import AppException from '#exceptions/app_exception'
import AssistantFeedbackService from '#services/assistant_feedback_service'
import {
  assistantFeedbackValidator,
  assistantMessageIdValidator,
  assistantPeriodValidator,
} from '#validators/assistant'
import { uuidValidator } from '#validators/common'
import type { ToolContext } from '#assistant/types'

/** 👍/👎 on Pipo's answers (each person their own) and the store's insights (managers). */
@inject()
export default class AssistantFeedbackController {
  constructor(private feedback: AssistantFeedbackService) {}

  async update(ctx: HttpContext) {
    const { conversationId, messageId } = await this.#message(ctx)
    const data = await ctx.request.validateUsing(assistantFeedbackValidator)
    const context = await this.#context(ctx)
    return ok(await this.feedback.rate(context, conversationId, messageId, data))
  }

  async destroy(ctx: HttpContext) {
    const { conversationId, messageId } = await this.#message(ctx)
    await this.feedback.clear(await this.#context(ctx), conversationId, messageId)
    return messageOnly('Avaliação removida.')
  }

  /** Managers: the store's totals and who uses Pipo the most. */
  async insights(ctx: HttpContext) {
    const { days } = await ctx.request.validateUsing(assistantPeriodValidator, {
      data: ctx.request.qs(),
    })
    const storeId = await uuidValidator.validate(ctx.params.storeId)
    return ok(await this.feedback.insights(await Store.findOrFail(storeId), days ?? 30))
  }

  async #message({ params }: HttpContext) {
    return {
      conversationId: await uuidValidator.validate(params.conversationId),
      messageId: await assistantMessageIdValidator.validate(params.messageId),
    }
  }

  async #context({ params, auth }: HttpContext): Promise<ToolContext> {
    const storeId = await uuidValidator.validate(params.storeId)
    const user = auth.getUserOrFail()
    const [store, role] = await Promise.all([Store.findOrFail(storeId), user.storeRole(storeId)])
    // storeAccess and frontOfHouse ran already.
    if (!role) throw new AppException('Sem acesso a esta loja.', 403, 'E_FORBIDDEN')
    return { store, user, role }
  }
}
