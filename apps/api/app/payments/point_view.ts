import type Payment from '#models/payment'

/** What the staff see of a machine charge, for one order or several. */
export function pointChargeView(
  payment: Payment,
  extra: {
    terminals: { terminalId: string; name: string }[]
    simulated: boolean
    resumed?: boolean
  }
) {
  return {
    id: payment.id,
    status: payment.status,
    statusDetail: payment.statusDetail,
    terminalId: payment.pointTerminalId,
    amount: payment.amount,
    expiresAt: payment.expiresAt?.toISO() ?? null,
    createdAt: payment.createdAt.toISO(),
    /** "Simular" in the POS: the dev fake or the virtual machine (test credentials). */
    simulated: extra.simulated,
    terminalName:
      extra.terminals.find((terminal) => terminal.terminalId === payment.pointTerminalId)?.name ??
      null,
    /** This charge was already waiting: the screen picks it up again. */
    resumed: extra.resumed ?? false,
  }
}
