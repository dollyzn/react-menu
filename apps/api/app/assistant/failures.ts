import { APICallError } from 'ai'
import { toolErrorMessage } from '#assistant/tools'

/** What went wrong in a model call: for the log, and for the person. Pure. */

/**
 * What to log of an error: never the whole AI SDK error, whose request body
 * holds the conversation (customers, notes, photos in base64).
 */
export function errorSummary(error: unknown) {
  if (!(error instanceof Error)) return { message: String(error) }
  const fields = error as Error & { statusCode?: number; url?: string }
  return {
    name: error.name,
    message: error.message,
    statusCode: fields.statusCode,
    url: fields.url,
  }
}

/** Friendly text for what went wrong (never the provider's raw error). */
export function failureText(error: unknown) {
  const known = toolErrorMessage(error)
  if (known) return known
  if (APICallError.isInstance(error)) {
    if (error.statusCode === 401 || error.statusCode === 403) {
      return 'A chave da API do assistente foi recusada. Um gerente pode trocá-la em Configurações da loja.'
    }
    if (error.statusCode === 400) {
      return 'O provedor recusou esta conversa. Tente de novo; se continuar, comece uma conversa nova (ícone de lápis).'
    }
    if (error.statusCode === 404) {
      return 'O modelo configurado não foi encontrado no provedor. Confira o nome em Configurações da loja.'
    }
    if (error.statusCode === 429) {
      return 'O provedor do assistente está limitando os pedidos (ou os créditos acabaram). Tente de novo em instantes.'
    }
    if ((error.statusCode ?? 0) >= 500) {
      return 'O provedor do assistente está fora do ar por um momento. Tente de novo daqui a pouco.'
    }
  }
  return 'Algo deu errado ao gerar a resposta. Tente de novo.'
}
