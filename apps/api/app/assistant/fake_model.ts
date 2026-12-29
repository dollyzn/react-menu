import { SUGGESTIONS_MARKER } from '#assistant/prompt'
import { COPILOT_MARKER } from '#attendant/copilot'
import { DateTime } from 'luxon'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import { type ModelCall, say, scriptedModel, type StreamPart } from '#assistant/scripted_model'
import { brl } from '#helpers/money'

type Message = ModelCall['prompt'][number]
type ToolResult = { toolName: string; output: { type: string; value?: unknown; reason?: string } }

const dayMonth = (iso: string) => DateTime.fromISO(iso).toFormat('dd/MM')

const normalize = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** The person's last question (not the context block the server adds). */
function lastQuestion(prompt: Message[]) {
  for (const message of [...prompt].reverse()) {
    if (message.role !== 'user') continue
    const text = message.content
      .map((part) => (part.type === 'text' && !part.text.startsWith('<contexto>') ? part.text : ''))
      .join(' ')
      .trim()
    if (text) return normalize(text)
  }
  return ''
}

const valueOf = (result: ToolResult) =>
  result.output.type === 'json' || result.output.type === 'text'
    ? (result.output.value as any)
    : null

/**
 * Development and e2e only (ASSISTANT_FAKE_MODEL): picks a tool by keywords
 * in the last question and sums up the result in a sentence. It goes through
 * the same tools, approvals and stream as a real model, without a key.
 */
export function fakeModel() {
  return scriptedModel(
    ({ prompt }) => {
      if (isSuggestionsRequest(prompt))
        return say.text(JSON.stringify({ suggestions: nextQuestions(prompt) }))
      if (isCopilotRequest(prompt)) return say.text(JSON.stringify(copilotReading(prompt)))
      const last = prompt.at(-1)
      if (last?.role === 'tool') {
        const results = last.content.filter((part) => part.type === 'tool-result') as ToolResult[]
        return followUp(prompt, results) ?? say.text(summarize(results))
      }
      return plan(lastQuestion(prompt))
    },
    { provider: 'fake', modelId: 'assistente-de-teste' }
  )
}

const isSuggestionsRequest = (prompt: Message[]) =>
  prompt.some(
    (message) => message.role === 'system' && message.content.includes(SUGGESTIONS_MARKER)
  )

const isCopilotRequest = (prompt: Message[]) =>
  prompt.some((message) => message.role === 'system' && message.content.includes(COPILOT_MARKER))

/** The WhatsApp copilot's reading: the customer's last words, and replies around them. */
function copilotReading(prompt: Message[]) {
  const transcript = prompt
    .filter((message) => message.role === 'user')
    .flatMap((message) => message.content)
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('\n')
  const lastCustomer =
    transcript
      .split('\n')
      .filter((line) => line.startsWith('Cliente:'))
      .at(-1)
      ?.slice('Cliente:'.length)
      .trim() ?? ''
  return {
    resumo: lastCustomer
      ? `O cliente escreveu por último: "${lastCustomer.slice(0, 120)}".`
      : 'A conversa ainda não tem mensagens do cliente.',
    proximoPasso: lastCustomer ? 'Responder o cliente' : '',
    respostas: [
      'Oi! Aqui é da loja, já vou te ajudar. 😊',
      'Quer que eu te mande o cardápio com os preços de agora?',
    ],
  }
}

/** The follow-ups of the last answer, by the tools it used. */
function nextQuestions(prompt: Message[]) {
  const transcript = JSON.stringify(prompt.at(-1)?.content ?? '')
  if (transcript.includes('sales_summary'))
    return ['E o horário de pico?', 'Qual item mais cresceu?', 'Compara com o mês passado']
  if (transcript.includes('stock_forecast'))
    return ['Quanto preciso comprar?', 'Quais itens usam esse insumo?', 'Lança uma compra']
  if (transcript.includes('menu_items'))
    return ['Quais itens estão pausados?', 'Quais grupos cada item usa?', 'Aumenta R$ 1 nos doces']
  if (transcript.includes('whatsapp_status'))
    return [
      'Liga o aviso de entregue',
      'Por que uma mensagem falhou?',
      'Tem pedido atrasado agora?',
    ]
  if (transcript.includes('orders_now'))
    return ['Tem pedido atrasado?', 'Aumenta o tempo de retirada', 'Quem está com fiado?']
  return ['Como está o dia até agora?', 'O que pode acabar no sábado?', 'Quanto vendi ontem?']
}

function plan(q: string): StreamPart[] {
  const today = DateTime.now().setZone(BUSINESS_TIMEZONE)
  const day = (date: DateTime) => date.toISODate()!
  const lastWeek = { from: day(today.minus({ days: 6 })), to: day(today) }

  if (/whatsapp|zap|avisos?\b|mensage.* falh|falh.* mensage/.test(q)) {
    // "Liga o aviso de entregue", "desliga os avisos": the settings; else how it is.
    const on = /\bliga/.test(q) && !/desliga/.test(q)
    if (/\b(liga|desliga)/.test(q)) {
      const notice = /entreg/.test(q)
        ? 'completed'
        : /pront/.test(q)
          ? 'ready'
          : /prepar/.test(q)
            ? 'preparing'
            : /cancel/.test(q)
              ? 'cancelled'
              : null
      const change = notice
        ? { notices: { [notice]: on } }
        : /histor|entrar|login/.test(q)
          ? { customerLogin: on }
          : { notifyOrders: on }
      return [
        ...say.text('Confira a mudança no WhatsApp:'),
        ...say.tool('update_whatsapp_settings', change),
      ]
    }
    return [
      ...say.reasoning('Vejo a conexão e as mensagens de hoje.'),
      ...say.tool('whatsapp_status', {}),
    ]
  }
  // "Marca o pedido 12 como pronto", "recebe o pedido 12 no pix e entrega", "entrega o pedido 12".
  const number = Number(q.match(/pedido #?(\d+)/)?.[1])
  if (number) {
    if (/\bmarca .*pronto/.test(q)) {
      return [...say.text('Confira:'), ...say.tool('mark_order_ready', { number })]
    }
    if (/pagar depois|fiado/.test(q)) {
      const deliver = /entrega|levou/.test(q)
      return [...say.text('Confira:'), ...say.tool('mark_pay_later', { number, deliver })]
    }
    // "Dá 10% de desconto no pedido 12 e cobra 2 reais de embalagem".
    const off = q.match(/(\d+) ?(%|reais) de desconto/)
    const added = q.match(/cobra (\d+) reais de (\w+)/)
    if (off || added) {
      const discount = off && { type: off[2] === '%' ? 'percent' : 'amount', value: Number(off[1]) }
      const surcharge = added && { type: 'amount', value: Number(added[1]), reason: added[2] }
      return [
        ...say.text('Confira o valor:'),
        ...say.tool('adjust_order_total', {
          number,
          ...(discount && { discount }),
          ...(surcharge && { surcharge }),
        }),
      ]
    }
    if (/\b(recebe|pagou)\b/.test(q)) {
      const method = /pix/.test(q)
        ? 'pix'
        : /credito/.test(q)
          ? 'credit'
          : /debito/.test(q)
            ? 'debit'
            : 'cash'
      const deliver = /entrega|levou/.test(q)
      return [
        ...say.text('Confira o pagamento:'),
        ...say.tool('receive_payment', { number, method, deliver }),
      ]
    }
    if (/\bentrega\b/.test(q)) {
      return [...say.text('Confira a entrega:'), ...say.tool('deliver_order', { number })]
    }
    return say.tool('order_details', { number })
  }
  if (/cozinha/.test(q)) {
    return [...say.reasoning('Olho a fila da cozinha.'), ...say.tool('kitchen_queue', {})]
  }
  // Not "horário de pico" (a sales question).
  if (/horario de (funcionamento|cada dia)|(abre|fecha) .*(domingo|segunda)/.test(q)) {
    // "Abre também no domingo, das 18h às 23h" / "Fecha na segunda-feira".
    if (/(abre|fecha) .*(domingo|segunda)/.test(q)) {
      const weekday = /domingo/.test(q) ? 0 : 1
      const intervals = /fecha/.test(q) ? [] : [{ opens: '18:00', closes: '23:00' }]
      return [
        ...say.text('Confira o novo horário:'),
        ...say.tool('set_opening_hours', { days: [{ day: weekday, intervals }] }),
      ]
    }
    return [...say.reasoning('Vejo o horário de cada dia.'), ...say.tool('store_status', {})]
  }
  if (/(fecha|fechar|abre|abrir) a loja/.test(q)) {
    const status = /abr/.test(q.match(/(fecha|fechar|abre|abrir) a loja/)![1]) ? 'open' : 'closed'
    return [
      ...say.text(`Vou ${status === 'open' ? 'abrir' : 'fechar'} a loja. Confira:`),
      ...say.tool('set_store_status', { status }),
    ]
  }
  // "Recebe o fiado da Ana no pix".
  const debtor = q.match(/recebe o fiado d[aeo] (.+?) (no pix|em dinheiro)/)
  if (debtor) {
    const method = debtor[2] === 'no pix' ? 'pix' : 'cash'
    return [
      ...say.text('Confira o recebimento:'),
      ...say.tool('receive_pay_later', { customer: debtor[1], method }),
    ]
  }
  if (/fiado|devendo|pagar depois/.test(q)) {
    return [
      ...say.reasoning('Os fiados em aberto estão em "Pagar depois".'),
      ...say.tool('pay_later_open', {}),
    ]
  }
  if (/atras|demor|fila|quadro|agora/.test(q)) {
    return [...say.reasoning('Olho o quadro de pedidos de hoje.'), ...say.tool('orders_now', {})]
  }
  if (/estoque|acab|falt|insumo/.test(q)) {
    const saturday = today.minus({ days: (today.weekday + 1) % 7 || 7 })
    return [
      ...say.reasoning('Uso o último sábado como base e projeto um dia.'),
      ...say.tool('stock_forecast', { baseFrom: day(saturday), baseTo: day(saturday), days: 1 }),
    ]
  }
  if (/grupo|opciona|obrigat/.test(q)) {
    // The two asks of the store: optional cheese on the Premium ones, the optionals on the strips.
    const items = /tirinha/.test(q)
      ? say.tool('menu_items', { search: 'Tirinha' })
      : /porc/.test(q)
        ? say.tool('menu_items', { category: 'Porç' })
        : /premium/.test(q)
          ? say.tool('menu_items', { category: 'Premium' })
          : []
    return [
      ...say.reasoning('Vejo os grupos de escolha e quem usa cada um.'),
      ...say.tool('option_groups', {}),
      ...items,
    ]
  }
  if (/(cria|monta|cadastra) .*(itens|cardapio)/.test(q)) {
    // As from a menu photo: a few categories, one already in the store.
    const burger = (name: string, price: number, description: string) => ({
      name,
      price,
      description,
    })
    return [
      ...say.reasoning('Li o cardápio da foto e separei por categoria.'),
      ...say.tool('create_menu_items', {
        categories: [
          {
            name: 'Hambúrguer artesanal',
            items: [
              burger('X-Bacon', 24, 'Hambúrguer 150 g, presunto, muçarela e bacon.'),
              burger('X-Salada', 22, 'Alface, tomate, hambúrguer 150 g, presunto e muçarela.'),
              burger(
                'X-Tudo artesanal com nome bem comprido',
                29.9,
                'Hambúrguer 150 g, presunto, muçarela, salada, salsicha, ovo, milho e batata palha.'
              ),
            ],
          },
          {
            name: 'Lanches com frango',
            items: [
              burger('Frango bacon', 21, 'Frango, bacon, muçarela e salada.'),
              burger('Frango tudo', 25, 'Frango, muçarela, milho, salsicha, ovo e salada.'),
            ],
          },
          { name: 'Bebidas', items: [{ name: 'Refrigerante litro', price: 12 }] },
        ],
      }),
    ]
  }
  if (/pausa|volta a vender|preco|aument|reaj|cardapio|item|itens/.test(q)) {
    return [
      ...say.reasoning('Primeiro procuro os itens no cardápio.'),
      ...say.tool('menu_items', {}),
    ]
  }
  if (/pedido|cliente/.test(q)) {
    return say.tool('find_orders', lastWeek)
  }
  if (/vend|fatur|ticket|semana|hoje|ontem/.test(q)) {
    return [
      ...say.reasoning('Comparo os últimos 7 dias com os 7 anteriores.'),
      ...say.tool('sales_summary', lastWeek),
    ]
  }
  return say.text(
    'Este é o assistente de teste (sem modelo de verdade). Pergunte sobre **vendas da semana**, **o que pode acabar no estoque**, **pedidos atrasados**, **fiado em aberto**, **itens do cardápio** ou peça para **pausar** um item.'
  )
}

/** "Pausa o pastel de carne": after listing the menu, asks to switch the matching item off. */
function followUp(prompt: Message[], results: ToolResult[]): StreamPart[] | null {
  const q = lastQuestion(prompt)
  const groups = results.find((result) => result.toolName === 'option_groups')
  const listedItems = results.find((result) => result.toolName === 'menu_items')
  if (groups && listedItems) return groupFollowUp(q, valueOf(groups), valueOf(listedItems))
  const resume = /volta a vender|despausa/.test(q)
  if (!resume && !/\bpausa/.test(q)) return null
  const listed = results.find((result) => result.toolName === 'menu_items')
  const items: { id: string; name: string }[] = listed ? (valueOf(listed)?.items ?? []) : []
  if (!items.length) return null
  const words = q.split(/\s+/).filter((word) => word.length > 3)
  // The whole name first ("Pastel de Carne" over "Pastel de Carne Seca"), then any word.
  const match =
    [...items]
      .sort((a, b) => b.name.length - a.name.length)
      .find((item) => q.includes(normalize(item.name))) ??
    items.find((item) => words.some((word) => normalize(item.name).includes(word))) ??
    items[0]
  return [
    ...say.text(
      `Vou ${resume ? 'voltar a vender' : 'pausar'} **${match.name}**. Confira e aprove:`
    ),
    ...say.tool('update_items', {
      changes: [{ itemId: match.id, isAvailable: resume }],
      summary: `${resume ? 'Voltar a vender' : 'Pausar'} ${match.name}`,
    }),
  ]
}

/** After reading the groups and the items: the change, waiting for approval. */
function groupFollowUp(q: string, groups: any, listed: any): StreamPart[] | null {
  const itemIds = (listed?.items ?? []).map((item: { id: string }) => item.id)
  const byName = (name: string) =>
    (groups?.groups ?? []).find((group: { name: string }) => group.name === name)
  if (!itemIds.length) return null
  if (/tirinha|porc/.test(q) && byName('Opcionais')) {
    return [
      ...say.text('Coloco o grupo **Opcionais** (orégano e alho frito) nesses itens. Confira:'),
      ...say.tool('update_item_extras', { itemIds, addGroupIds: [byName('Opcionais').id] }),
    ]
  }
  const cheese = byName('Escolha o queijo')
  if (/premium/.test(q) && cheese) {
    return [
      ...say.text(
        '"Escolha o queijo" é usado por outros pastéis: crio uma cópia opcional só para os Premium. Confira:'
      ),
      ...say.tool('create_option_group', {
        name: 'Escolha o queijo (opcional)',
        minChoices: 0,
        maxChoices: cheese.maxChoices,
        copyFrom: cheese.id,
        itemIds,
        replaceGroupId: cheese.id,
      }),
    ]
  }
  return null
}

function summarize(results: ToolResult[]) {
  return results
    .map((result) => {
      if (result.output.type === 'execution-denied') return 'Tudo bem, não alterei nada.'
      if (result.output.type.startsWith('error'))
        return `Não consegui: ${String(result.output.value)}`
      const data = valueOf(result)
      switch (result.toolName) {
        case 'sales_summary':
          return `De ${dayMonth(data.period.from)} a ${dayMonth(data.period.to)}: **${brl(data.summary.revenue)}** em ${data.summary.orders} pedidos (antes: ${brl(data.summary.previous.revenue)}).`
        case 'stock_forecast':
          return data.enabled
            ? `${data.ingredients.filter((row: any) => row.status !== 'ok').length} insumos precisam de atenção.`
            : 'A loja não controla estoque.'
        case 'orders_now':
          return `${data.orders.length} pedidos abertos, ${data.orders.filter((row: any) => row.late).length} passando do tempo.`
        case 'kitchen_queue':
          return `${data.units} unidades para fazer.`
        case 'mark_order_ready':
          return `Pronto: o pedido **#${data.number}** está pronto para retirada.`
        case 'receive_payment':
          return data.notDelivered
            ? `Recebi ${brl(data.amount)} do pedido **#${data.number}**, mas não entreguei: ${data.notDelivered}`
            : `Pronto: ${brl(data.amount)} recebidos do pedido **#${data.number}**${data.status === 'completed' ? ', já entregue' : ''}.`
        case 'deliver_order':
          return `Pronto: pedido **#${data.number}** entregue.`
        case 'adjust_order_total':
          return `Pronto: o pedido **#${data.number}** agora custa ${brl(data.total)}.`
        case 'mark_pay_later':
          return data.notDelivered
            ? `O pedido **#${data.number}** ficou para pagar depois, mas não entreguei: ${data.notDelivered}`
            : `Pronto: o pedido **#${data.number}** ficou para pagar depois${data.status === 'completed' ? ' e foi entregue' : ''}.`
        case 'receive_pay_later':
          return `Pronto: ${brl(data.amount)} recebidos de ${data.orders} pedido(s).`
        case 'pay_later_open':
          return `${data.count} pedidos em fiado, ${brl(data.total)} no total.`
        case 'menu_items':
          return `${data.items.length} itens no cardápio.`
        case 'option_groups':
          return `${data.groups.length} grupos de escolha.`
        case 'update_item_extras':
          return `Pronto: ${data.items} item(ns) alterado(s).`
        case 'create_option_group':
          return `Pronto: grupo **${data.name}** criado em ${data.items} item(ns).`
        case 'find_orders':
          return `${data.total} pedidos no período.`
        case 'update_items':
          return `Pronto: ${data.updated} item(ns) alterado(s).`
        case 'set_opening_hours':
          return data.scheduleEnabled
            ? 'Pronto: o horário de funcionamento foi atualizado.'
            : 'Pronto: o horário ficou salvo; a loja segue aberta e fechada à mão.'
        case 'set_store_status':
          return data.isOpen ? 'Pronto: a loja está aberta.' : 'Pronto: a loja está fechada.'
        case 'whatsapp_status': {
          const sent = data.today.sent + data.today.delivered + data.today.read
          return data.broken || data.paymentIssue
            ? 'O WhatsApp precisa de atenção: veja o problema no cartão.'
            : `WhatsApp **${data.number}**: ${sent} mensagens hoje, ${data.today.failed} falharam.`
        }
        case 'update_whatsapp_settings':
          return 'Pronto: o WhatsApp foi atualizado.'
        default:
          return 'Pronto.'
      }
    })
    .join('\n\n')
}
