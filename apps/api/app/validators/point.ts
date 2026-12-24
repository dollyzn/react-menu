import vine from '@vinejs/vine'
import { POINT_PAYMENT_TYPES } from '#payments/point'

const terminalId = vine
  .string()
  .trim()
  .maxLength(120)
  .regex(/^[\w-]+$/)

/** How the store's card machines charge. */
const pointSettingsValidator = vine.create(
  vine.object({
    paymentTypes: vine.array(vine.enum(POINT_PAYMENT_TYPES)).minLength(1).distinct(),
    maxInstallments: vine.number().withoutDecimals().min(1).max(12),
    printTicket: vine.boolean(),
    kitchenAfterPayment: vine.boolean().optional(),
  })
)

/** Turning a machine on for the store. */
const pointTerminalValidator = vine.create(
  vine.object({
    terminalId,
    name: vine.string().trim().minLength(1).maxLength(60),
  })
)

/** A charge from the POS: how the machine charges it. */
const pointChargeValidator = vine.create(
  vine.object({
    terminalId: terminalId.clone().optional(),
    paymentType: vine.enum(POINT_PAYMENT_TYPES),
    installments: vine.number().withoutDecimals().min(1).max(12).optional(),
  })
)

/** One charge for several "pagar depois" orders of a customer (ADR 0031). */
const pointBatchValidator = vine.create(
  vine.object({
    orderIds: vine.array(vine.string().uuid()).minLength(2).maxLength(100).distinct(),
    /** The total on screen: refused (409) if what is due changed meanwhile. */
    amount: vine.number().min(0.01).max(999999.99),
    terminalId: terminalId.clone().optional(),
    paymentType: vine.enum(POINT_PAYMENT_TYPES),
    installments: vine.number().withoutDecimals().min(1).max(12).optional(),
  })
)

const pointSimulateValidator = vine.create(vine.object({ approve: vine.boolean() }))

export {
  pointSettingsValidator,
  pointTerminalValidator,
  pointChargeValidator,
  pointBatchValidator,
  pointSimulateValidator,
  terminalId as terminalIdRule,
}
