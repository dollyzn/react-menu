/** The title of a reply whose job gave up because Meta kept not answering. */
export const NO_ANSWER = 'A Meta não respondeu'

/**
 * Why a message didn't reach the customer, in the team's words (ADR 0030):
 * Meta's error codes (Cloud API) turned into what to do about them. Pure.
 */
export function sendFailure(code: number | null, title: string | null): string {
  switch (code) {
    case 190:
    case 131005:
    case 10:
    case 200:
      return 'A conexão da loja com o WhatsApp expirou. Um gerente precisa reconectar o número em Loja › WhatsApp.'
    case 131047:
      return 'Passaram 24 horas da última mensagem do cliente: o WhatsApp só deixa responder quando ele escrever de novo.'
    case 131026:
      return 'O WhatsApp não entregou: o número pode não ter WhatsApp ou estar com o app desatualizado.'
    case 131042:
      return 'A Meta recusou por um problema na forma de pagamento da conta do WhatsApp.'
    case 130429:
    case 131048:
    case 131056:
      return 'Muitas mensagens em pouco tempo para este número. Espere um pouco e tente de novo.'
    case 131000:
    case 131016:
    case 1:
    case 2:
      return 'O WhatsApp não respondeu agora. Tente de novo em instantes.'
    case 131051:
    case 131052:
    case 131053:
      return 'O WhatsApp não aceitou o conteúdo desta mensagem.'
    case null:
      // Ours, in the team's words.
      if (title === NO_ANSWER)
        return 'O WhatsApp não respondeu a tempo. Tente de novo em instantes.'
      if (title === 'WhatsApp desconectado')
        return 'O WhatsApp da loja está desconectado. Um gerente pode reconectar em Loja › WhatsApp.'
      if (title === 'Modelo de mensagem não aprovado')
        return 'Não foi enviada: o modelo dessa mensagem ainda não foi aprovado pela Meta.'
      if (title === 'Erro interno' || !title)
        return 'Não foi enviada por um erro do sistema. Tente de novo.'
      // Refused without a code (an HTTP error without Meta's body): trying again rarely helps.
      return 'O WhatsApp não aceitou esta mensagem. Se tentar de novo não resolver, fale com o suporte.'
    default:
      // Meta's own title is English and technical: the code is enough for support.
      return `O WhatsApp recusou a mensagem (código ${code}).`
  }
}
