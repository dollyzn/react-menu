import { createHash } from 'node:crypto'
import { jsonSchema, tool, type ToolSet } from 'ai'
import type { AssistantApprovalPreview } from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import type { ToolContext } from '#assistant/types'
import { SYSTEM_PROMPT } from '#assistant/prompt'
import { type ToolDefinition, ToolError } from '#assistant/tools/shared'
import { itemSales, salesSummary, todayOverview } from '#assistant/tools/reports'
import { recordStock, stockForecast } from '#assistant/tools/stock'
import {
  cancelOrder,
  findOrders,
  orderDetails,
  ordersNow,
  payLaterOpen,
} from '#assistant/tools/orders'
import {
  deliverOrder,
  kitchenQueue,
  markOrderReady,
  receivePayment,
} from '#assistant/tools/counter'
import { adjustOrderTotal, markPayLater, receivePayLater } from '#assistant/tools/order_money'
import { createMenuItems, menuItems, updateItemDetails, updateItems } from '#assistant/tools/menu'
import { setOpeningHours, setPickupTime, setStoreStatus, storeStatus } from '#assistant/tools/store'
import { recipes, setRecipe } from '#assistant/tools/recipes'
import {
  createOptionGroup,
  createAddons,
  updateAddons,
  optionGroups,
  updateItemExtras,
  updateOptionGroup,
} from '#assistant/tools/option_groups'
import {
  answerCancelRequest,
  cancelRequestsTool,
  partnersTool,
  settlePartnerCommission,
} from '#assistant/tools/partners'
import { updateWhatsAppSettings, whatsappStatus } from '#assistant/tools/whatsapp'
import {
  createCoupon,
  createPromotion,
  discountsTool,
  pauseDiscount,
} from '#assistant/tools/discounts'

export { ToolError, type ToolDefinition } from '#assistant/tools/shared'

/**
 * Every tool, sent to the model in this order on every request (the list is
 * part of the cached prefix: never filter it per person; roles are enforced
 * when a tool runs).
 */
export const TOOLS: ToolDefinition[] = [
  salesSummary,
  itemSales,
  stockForecast,
  ordersNow,
  findOrders,
  payLaterOpen,
  menuItems,
  storeStatus,
  todayOverview,
  orderDetails,
  updateItems,
  updateItemDetails,
  optionGroups,
  updateOptionGroup,
  createOptionGroup,
  createAddons,
  updateAddons,
  updateItemExtras,
  recordStock,
  recipes,
  setRecipe,
  createMenuItems,
  setStoreStatus,
  setPickupTime,
  cancelOrder,
  partnersTool,
  cancelRequestsTool,
  settlePartnerCommission,
  answerCancelRequest,
  // Added last: the list is part of the cached prefix.
  whatsappStatus,
  updateWhatsAppSettings,
  discountsTool,
  createPromotion,
  createCoupon,
  pauseDiscount,
  setOpeningHours,
  kitchenQueue,
  markOrderReady,
  receivePayment,
  deliverOrder,
  adjustOrderTotal,
  markPayLater,
  receivePayLater,
]

/**
 * Version of Pipo's instructions (a short hash of the system prompt and of
 * every tool's name, description and parameters, which the model reads as
 * instructions too): kept in each answer's metadata, so ratings compare one
 * version of Pipo with the next.
 */
export const PROMPT_VERSION = createHash('sha256')
  .update(SYSTEM_PROMPT)
  .update(
    JSON.stringify(
      TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
    )
  )
  .digest('hex')
  .slice(0, 8)

export const NO_PERMISSION = 'Sem permissão: só os gerentes da loja podem usar isso.'

/** Hooks of a request into its stream: the approval cards and what they read. */
export type ApprovalHooks = {
  /** Shows the card of a write (a `data-approval` part keyed by the call). */
  show: (toolCallId: string, preview: AssistantApprovalPreview, state: unknown) => void
  /** What the card's preview read (from the saved conversation), for the write. */
  stateOf: (toolCallId: string) => unknown
}

/**
 * The tools of one request (AI SDK `tool()`s bound to who is asking) and the
 * approvals of the writes. Inputs are validated with the VineJS schemas;
 * every call checks the role again, so the same list goes to every person
 * (it is part of the cached prefix).
 */
export function buildTools(ctx: ToolContext, hooks: ApprovalHooks) {
  const previewErrors = new Map<string, unknown>()
  const tools: ToolSet = {}
  const toolApproval: Record<
    string,
    (input: any, options: { toolCallId: string }) => Promise<'user-approval' | 'not-applicable'>
  > = {}

  for (const definition of TOOLS) {
    const allowed = definition.roles.includes(ctx.role)
    tools[definition.name] = tool({
      description: definition.description,
      inputSchema: jsonSchema<any>(definition.inputSchema, {
        validate: async (value) => {
          try {
            return { success: true, value: await definition.validate(value) }
          } catch (error) {
            return {
              success: false,
              error: new Error(toolErrorMessage(error) ?? 'Parâmetros inválidos.'),
            }
          }
        },
      }),
      execute: async (input: any, { toolCallId }: { toolCallId: string }) => {
        if (!allowed) throw new ToolError(NO_PERMISSION)
        if (!definition.approval) return await definition.run!(input, ctx)
        if (previewErrors.has(toolCallId)) throw previewErrors.get(toolCallId)
        return await definition.approval.apply(input, ctx, hooks.stateOf(toolCallId))
      },
    })

    const approval = definition.approval
    if (approval) {
      toolApproval[definition.name] = async (input, { toolCallId }) => {
        // Someone who can't write gets "Sem permissão" from execute, not a card.
        if (!allowed) return 'not-applicable'
        try {
          // Checked again when the answer comes: the card stays as the person read it.
          const saved = hooks.stateOf(toolCallId)
          const { preview, state } = await approval.preview(input, ctx, toolCallId, saved)
          if (saved === null) hooks.show(toolCallId, preview, state)
          return 'user-approval'
        } catch (error) {
          // Nothing to approve (an item that isn't there): the call fails with the reason.
          previewErrors.set(toolCallId, error)
          return 'not-applicable'
        }
      }
    }
  }
  return { tools, toolApproval }
}

/** What the model reads when a tool fails (validation, permission, business rules). */
export function toolErrorMessage(error: unknown) {
  if (error instanceof ToolError) return error.message
  if (error instanceof AppException) return error.message
  const messages = (error as { messages?: { field: string; message: string }[] })?.messages
  if (Array.isArray(messages)) {
    return `Parâmetros inválidos: ${messages.map((m) => `${m.field}: ${m.message}`).join('; ')}`
  }
  return null
}
