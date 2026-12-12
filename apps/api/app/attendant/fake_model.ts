import { normalize } from '#attendant/intents'
import { type ModelCall, say, scriptedModel, type StreamPart } from '#assistant/scripted_model'

type Message = ModelCall['prompt'][number]
type ToolResult = { toolName: string; output: { type: string; value?: unknown } }

const NUMBERS: Record<string, number> = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
}

/** The customer's words of the turn (not the context block). */
function customerWords(prompt: Message[]) {
  for (const message of [...prompt].reverse()) {
    if (message.role !== 'user') continue
    const text = message.content
      .map((part) =>
        part.type === 'text' ? part.text.replace(/<contexto>[\s\S]*?<\/contexto>/, '') : ''
      )
      .join(' ')
      .trim()
    if (text) return normalize(text)
  }
  return ''
}

type MenuItem = { id: string; nome: string }

/**
 * Development and e2e only (ASSISTANT_FAKE_MODEL): reads the menu, puts
 * every item named in the message in the cart (with the number before its
 * name) and shows the summary. The same tools and buttons as a real model.
 */
export function fakeAttendantModel() {
  return scriptedModel(
    ({ prompt }): StreamPart[] => {
      const words = customerWords(prompt)
      const last = prompt.at(-1)
      if (last?.role !== 'tool') {
        if (/\b(atendente|falar com (uma )?pessoa)\b/.test(words)) {
          return say.tool('chamar_atendente', { reason: 'O cliente pediu uma pessoa.' })
        }
        return say.tool('cardapio', {})
      }
      const results = last.content.filter((part) => part.type === 'tool-result') as ToolResult[]
      const names = results.map((result) => result.toolName)
      if (names.includes('cardapio')) {
        const menu = results.find((result) => result.toolName === 'cardapio')!.output.value as {
          categorias?: { itens: MenuItem[] }[]
        }
        const items = (menu.categorias ?? []).flatMap((category) => category.itens)
        const asked = items
          .map((item) => {
            const name = normalize(item.nome)
            const at = words.indexOf(name)
            if (at < 0) return null
            const before = words.slice(0, at).trim().split(' ').at(-1) ?? ''
            const quantity = Number(before) || NUMBERS[before] || 1
            return { item, quantity }
          })
          .filter((found) => found !== null)
        if (asked.length === 0) {
          // Undecided: the menu's card and a couple of suggestions, like a real model.
          const picks = items.slice(0, 2).map((item) => item.nome.slice(0, 20))
          return [
            ...say.tool('enviar_cardapio', {}),
            ...(picks.length ? say.tool('sugerir_respostas', { opcoes: picks }) : []),
          ]
        }
        return asked.flatMap((found) =>
          say.tool('adicionar_ao_pedido', { itemId: found.item.id, quantity: found.quantity })
        )
      }
      if (names.includes('adicionar_ao_pedido')) {
        const refused = results.find(
          (result) => (result.output.value as { erro?: string } | undefined)?.erro
        )
        if (refused) return say.text((refused.output.value as { erro: string }).erro)
        return say.tool('mostrar_resumo', {})
      }
      if (names.includes('enviar_cardapio')) {
        return say.text('Esse é o nosso cardápio de agora ☝️ O que vai ser hoje?')
      }
      if (names.includes('mostrar_resumo')) return say.text('Confere o resumo aqui embaixo 👇')
      if (names.includes('chamar_atendente')) {
        return say.text('Certo! Alguém da equipe vai continuar com você por aqui.')
      }
      return say.text('Pronto!')
    },
    { provider: 'fake', modelId: 'atendente-de-teste' }
  )
}
