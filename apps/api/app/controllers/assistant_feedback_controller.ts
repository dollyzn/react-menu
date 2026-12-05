import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import { messageOnly, ok } from '#helpers/api_response'
import AssistantFeedbackService from '#services/assistant_feedback_service'
import {
  assistantFeedbackValidator,
  assistantMessageIdValidator,
  assistantPeriodValidator,
} from '#validators/assistant'
import { uuidValidator } from '#validators/common'
import { toolContextOf } from '#assistant/context'

/** 👍/👎 on Pipo's answers (each person their own) and the store's insights (managers). */
@inject()
export default class AssistantFeedbackController {
  constructor(private feedback: AssistantFeedbackService) {}

  async update(ctx: HttpContext) {
    const { conversationId, messageId } = await this.#message(ctx)
    const data = await ctx.request.validateUsing(assistantFeedbackValidator)
    const context = await toolContextOf(ctx)
    return ok(await this.feedback.rate(context, conversationId, messageId, data))
  }

  async destroy(ctx: HttpContext) {
    const { conversationId, messageId } = await this.#message(ctx)
    await this.feedback.clear(await toolContextOf(ctx), conversationId, messageId)
    return messageOnly('Avaliação removida.')
  }

  /** Managers: the store's totals and who uses Pipo the most. */
  async insights(ctx: HttpContext) {
    const { days } = await ctx.request.validateUsing(assistantPeriodValidator, {
      data: ctx.request.qs(),
    })
    const { store } = await toolContextOf(ctx)
    return ok(await this.feedback.insights(store, days ?? 30))
  }

  async #message({ params }: HttpContext) {
    return {
      conversationId: await uuidValidator.validate(params.conversationId),
      messageId: await assistantMessageIdValidator.validate(params.messageId),
    }
  }
}
