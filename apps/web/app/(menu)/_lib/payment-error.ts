import { getErrorMessage, isConnectionError } from "@/utils/get-error-message";

/** Why a payment didn't start, in the customer's words. */
export const paymentErrorText = (error: unknown) =>
  isConnectionError(error)
    ? "A conexão caiu. Tente de novo: nada é cobrado duas vezes."
    : getErrorMessage(error as { data?: { error?: string } }, "Não foi possível iniciar o pagamento.");
