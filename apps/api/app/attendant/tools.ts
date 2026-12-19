import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import AppException from '#exceptions/app_exception'
import { CartError, type CartLine } from '#attendant/cart'

/**
 * What the attendant's tools can do in one turn (ADR 0030), bound to one
 * store and one conversation (its phone) by `WhatsAppAttendantService`.
 * There is no tool that places an order: the customer's "Confirmar" does.
 */
export interface AttendantSession {
  menu(): Promise<unknown>
  storeInfo(): Promise<unknown>
  cart(): Promise<unknown>
  addToCart(line: CartLine): Promise<unknown>
  removeFromCart(line: number, quantity?: number): Promise<unknown>
  clearCart(): Promise<unknown>
  /** The summary with its buttons goes out after the model's answer. */
  showSummary(): Promise<unknown>
  /**
   * `follow`: the customer talks about an order in progress; its notices come
   * to the chat. `number`: the order they named.
   */
  myOrders(follow: boolean, number?: number): Promise<unknown>
  callPerson(reason: string): Promise<unknown>
  /** The menu's card (picture, prices of now, link) goes out with the answer. */
  sendMenu(): Promise<unknown>
  /** Up to three quick replies under the answer. */
  suggestReplies(options: string[]): Promise<unknown>
}

/** Errors the model reads and explains; anything else is a crash. */
export class AttendantToolError extends Error {}

/** What the model reads when a tool refuses (a rule of the store, a bad id). */
export function attendantToolMessage(error: unknown) {
  if (error instanceof AttendantToolError || error instanceof CartError) return error.message
  if (error instanceof AppException) return error.message
  return null
}

const uuid = z.string().uuid()

/** Every tool, in a fixed order (it is part of the cached prefix). */
export function attendantTools(session: AttendantSession): ToolSet {
  const run =
    <I>(work: (input: I) => Promise<unknown>) =>
    async (input: I) => {
      try {
        return await work(input)
      } catch (error) {
        const message = attendantToolMessage(error)
        if (message) return { erro: message }
        throw error
      }
    }

  return {
    cardapio: tool({
      description:
        'O cardápio à venda agora, para você consultar: categorias, itens (id, nome, preço, descrição; maisPedidoHoje, novo e promoção quando houver), grupos de escolha (id, mínimo, máximo, opções com id e preço) e adicionais. Itens esgotados ou pausados vêm em "indisponiveis". Para MOSTRAR o cardápio ao cliente, use enviar_cardapio.',
      inputSchema: z.object({}),
      execute: run(() => session.menu()),
    }),
    info_loja: tool({
      description:
        'A loja: se está aberta, até quando ou quando abre, horários da semana, endereço, tempo de espera de um pedido agora e formas de pagamento.',
      inputSchema: z.object({}),
      execute: run(() => session.storeInfo()),
    }),
    ver_pedido: tool({
      description: 'O pedido sendo montado nesta conversa, com as linhas numeradas e o total.',
      inputSchema: z.object({}),
      execute: run(() => session.cart()),
    }),
    adicionar_ao_pedido: tool({
      description:
        'Coloca um item no pedido. Use ids do cardapio. Escolhas de grupos vão em choices (groupId e addonId, uma entrada por escolha; repita a entrada para escolher a mesma opção duas vezes onde o grupo permite). Adicionais fora de grupos vão em addonIds. Devolve o pedido atualizado ou o motivo da recusa.',
      inputSchema: z.object({
        itemId: uuid,
        quantity: z.number().int().min(1).max(50),
        choices: z
          .array(z.object({ groupId: uuid, addonId: uuid }))
          .max(40)
          .optional(),
        addonIds: z.array(uuid).max(20).optional(),
        notes: z.string().max(200).optional().describe('Observação do cliente sobre o item.'),
      }),
      execute: run((input: CartLine) => session.addToCart(input)),
    }),
    tirar_do_pedido: tool({
      description:
        'Tira unidades de uma linha do pedido (o número da linha em ver_pedido), ou a linha toda sem quantity.',
      inputSchema: z.object({
        line: z.number().int().min(1),
        quantity: z.number().int().min(1).optional(),
      }),
      execute: run((input: { line: number; quantity?: number }) =>
        session.removeFromCart(input.line, input.quantity)
      ),
    }),
    limpar_pedido: tool({
      description: 'Apaga o pedido inteiro sendo montado.',
      inputSchema: z.object({}),
      execute: run(() => session.clearCart()),
    }),
    mostrar_resumo: tool({
      description:
        'Envia ao cliente, depois da sua resposta, o resumo do pedido com o total calculado pela loja e os botões Confirmar, Alterar e Cancelar. Use quando o cliente terminar de escolher.',
      inputSchema: z.object({}),
      execute: run(() => session.showSummary()),
    }),
    meus_pedidos: tool({
      description:
        'Os últimos pedidos deste número nesta loja: número, status, total, previsão. Com acompanhar true, os pedidos em andamento passam a ter os avisos (pronto, retirado) enviados nesta conversa: use true quando o cliente falar de um pedido em andamento ("cadê meu pedido", "já está pronto?", "fiz o pedido #70", "me avisa quando ficar pronto?", "você me avisa?"); false para só consultar o histórico (pedir o mesmo de novo). numero: o pedido que o cliente citou. citado true marca o pedido de que se trata (fale dele); hoje diz se é de hoje (os números recomeçam a cada dia). avisaPeloWhatsApp true: o aviso de pronto vem por aqui. semAvisoPorque diz por que não vem; o botão da página do pedido vai junto da sua resposta.',
      inputSchema: z.object({
        acompanhar: z
          .boolean()
          .describe('true quando o cliente fala de um pedido em andamento ou pede o aviso.'),
        numero: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('O número do pedido que o cliente citou ("pedido #70" → 70).'),
      }),
      execute: run((input: { acompanhar: boolean; numero?: number }) =>
        session.myOrders(input.acompanhar, input.numero)
      ),
    }),
    enviar_cardapio: tool({
      description:
        'Envia ao cliente, junto com a sua resposta, o cardápio da loja: uma imagem com os itens e os preços de agora e o botão para abrir o cardápio no site. Use quando o cliente quiser ver o cardápio, perguntar o que tem ou estiver indeciso. Uma vez por conversa costuma bastar.',
      inputSchema: z.object({}),
      execute: run(() => session.sendMenu()),
    }),
    sugerir_respostas: tool({
      description:
        'Mostra respostas rápidas embaixo da sua resposta (até 20 letras cada): até três viram botões; de quatro a dez, uma lista que o cliente abre em "Ver opções" (por exemplo os sabores de uma categoria). O toque do cliente chega como se ele tivesse escrito o texto da opção. Use quando houver escolhas óbvias para o próximo passo.',
      inputSchema: z.object({
        opcoes: z.array(z.string().min(1).max(20)).min(1).max(10),
      }),
      execute: run((input: { opcoes: string[] }) => session.suggestReplies(input.opcoes)),
    }),
    chamar_atendente: tool({
      description:
        'Passa a conversa para uma pessoa da equipe (o atendimento automático para nesta conversa). Use quando o cliente pedir uma pessoa ou o assunto não for resolvido pelas outras ferramentas.',
      inputSchema: z.object({
        reason: z.string().min(2).max(300).describe('Em poucas palavras, o que o cliente precisa.'),
      }),
      execute: run((input: { reason: string }) => session.callPerson(input.reason)),
    }),
  }
}
