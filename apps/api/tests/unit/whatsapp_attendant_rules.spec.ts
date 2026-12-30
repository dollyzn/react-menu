import { brl } from '#helpers/money'
import { cleanCopilot, copilotKey, copilotPrompt, copilotTranscript } from '#attendant/copilot'
import { mediaState } from '#attendant/media_state'
import { test } from '@japa/runner'
import { addLine, CartError, orderLines, removeLine, unitsIn } from '#attendant/cart'
import { asksForPerson, buttonId, parseButton, ruleIntent } from '#attendant/intents'
import {
  buttons,
  cartSummary,
  hoursLines,
  linkButton,
  menuCard,
  categoryItems,
  categoryList,
  menuMessage,
  openLine,
  orderPlaced,
  payChoice,
  type StoreFacts,
  text,
  welcome,
  withQuickReplies,
} from '#attendant/replies'
import { correctionNote, trimHistory } from '#attendant/history'
import { handOverUntil, takeOverUntil } from '#attendant/handoff'
import { quietFor, turnWait } from '#attendant/turn_timing'
import {
  customerName,
  firstName,
  inboundOf,
  isSilent,
  previewOf,
  replyPreview,
  storeStatus,
} from '#attendant/inbound'
import {
  changedContent,
  contentPreview,
  DELETED_TEXT,
  changedInbound,
  inboundPreview,
  echoAction,
  echoText,
  looksAutomatic,
} from '#attendant/echo'
import {
  inboundMessage,
  noticeQuote,
  outboundMessage,
  quotePreview,
  quotesOf,
  replyParts,
  withQuotes,
} from '#attendant/present'
import { DateTime } from 'luxon'
import type WhatsAppInboundMessage from '#models/whatsapp_inbound_message'
import type WhatsAppMessage from '#models/whatsapp_message'
import type { InboundMessage } from '#whatsapp/webhook'

const CARNE = '11111111-1111-4111-8111-111111111111'
const COCA = '22222222-2222-4222-8222-222222222222'
const GROUP = '33333333-3333-4333-8333-333333333333'
const QUEIJO = '44444444-4444-4444-8444-444444444444'

const store: StoreFacts = {
  name: 'JJ Pastéis',
  isOpen: true,
  closesAt: 'hoje às 18:00',
  opensAt: null,
  openingHours: null,
  address: 'Rua A, 1',
  menuUrl: 'https://menu.test/jj',
  waitMinutes: 12,
}

test.group('WhatsApp attendant: the cart', () => {
  test('the same line again adds up; a different pick is its own line', ({ assert }) => {
    let cart = addLine([], { itemId: CARNE, quantity: 2 })
    cart = addLine(cart, { itemId: CARNE, quantity: 1 })
    assert.deepEqual(cart, [{ itemId: CARNE, quantity: 3 }])

    cart = addLine(cart, {
      itemId: CARNE,
      quantity: 1,
      choices: [{ groupId: GROUP, addonId: QUEIJO }],
    })
    cart = addLine(cart, { itemId: COCA, quantity: 1, notes: '  bem gelada ' })
    assert.lengthOf(cart, 3)
    assert.equal(cart[2].notes, 'bem gelada')
    assert.equal(unitsIn(cart), 5)
    // Empty parts are left out of the order's lines.
    assert.deepEqual(orderLines([{ itemId: COCA, quantity: 1, addonIds: [], choices: [] }]), [
      { itemId: COCA, quantity: 1 },
    ])
  })

  test('removing: some units, or the whole line by its number', ({ assert }) => {
    const cart = [
      { itemId: CARNE, quantity: 3 },
      { itemId: COCA, quantity: 1 },
    ]
    assert.deepEqual(removeLine(cart, 1, 1), [
      { itemId: CARNE, quantity: 2 },
      { itemId: COCA, quantity: 1 },
    ])
    assert.deepEqual(removeLine(cart, 2), [{ itemId: CARNE, quantity: 3 }])
    assert.deepEqual(removeLine(cart, 1, 9), [{ itemId: COCA, quantity: 1 }])
    assert.throws(() => removeLine(cart, 3), CartError)
  })
})

test.group('WhatsApp attendant: buttons and words', () => {
  test('our button ids round-trip; anything else is not ours', ({ assert }) => {
    assert.deepEqual(parseButton(buttonId.confirm(7)), { kind: 'confirm', version: 7 })
    assert.deepEqual(parseButton(buttonId.pay('pix', 3)), {
      kind: 'pay',
      method: 'pix',
      version: 3,
    })
    assert.deepEqual(parseButton(buttonId.menu()), { kind: 'menu' })
    assert.deepEqual(parseButton(buttonId.category(12)), { kind: 'category', id: 12 })
    assert.isNull(parseButton('cat:abc'))
    assert.isNull(parseButton('pay:boleto:1'))
    assert.isNull(parseButton('confirm:x'))
    assert.isNull(parseButton('drop table'))
    assert.isNull(parseButton(null))
  })

  test('keywords without the AI, a person first', ({ assert }) => {
    assert.equal(ruleIntent('Oi, bom dia!'), 'greeting')
    assert.equal(ruleIntent('me manda o cardápio'), 'menu')
    assert.equal(ruleIntent('Vocês estão abertos?'), 'hours')
    assert.equal(ruleIntent('cadê meu pedido?'), 'orders')
    assert.equal(ruleIntent('quanto tempo demora?'), 'wait')
    assert.equal(ruleIntent('quero falar com um atendente sobre meu pedido'), 'human')
    assert.isTrue(asksForPerson('Quero falar com uma PESSOA'))
    assert.isFalse(asksForPerson('quero 2 pastéis para duas pessoas'))
    assert.isNull(ruleIntent('2 de carne e uma coca'))
  })
})

test.group('WhatsApp attendant: replies', () => {
  test("Meta's limits: three buttons, 20-character titles", ({ assert }) => {
    const reply = buttons('Escolha', [
      { id: 'a', title: 'Um título bem maior que vinte' },
      { id: 'b', title: 'B' },
      { id: 'c', title: 'C' },
      { id: 'd', title: 'D' },
    ])
    const action = (reply as any).interactive.action
    assert.lengthOf(action.buttons, 3)
    assert.isAtMost(action.buttons[0].reply.title.length, 20)
    const link = linkButton('Pague', 'Pagar e acompanhar o pedido', 'https://x.test/pedido/1')
    assert.isAtMost((link as any).interactive.action.parameters.display_text.length, 20)
  })

  test('the summary names its version and numbers its lines', ({ assert }) => {
    const reply = cartSummary(
      {
        lines: [
          { quantity: 2, name: 'Pastel de Carne', details: ['Catupiry'], total: 36 },
          { quantity: 1, name: 'Coca-Cola', details: [], total: 6 },
        ],
        subtotal: 42,
        promotionSavings: 0,
        total: 42,
      },
      5
    )[0] as any
    assert.include(reply.interactive.body.text, '• 2x Pastel de Carne: R$')
    assert.include(reply.interactive.body.text, '_Catupiry_')
    assert.include(reply.interactive.body.text, '*Total: R$')
    assert.deepEqual(
      reply.interactive.action.buttons.map((button: any) => button.reply.id),
      ['confirm:5', 'edit:5', 'cancel:5']
    )
    // A long cart: the lines go first as a text, the total stays above the buttons.
    const long = cartSummary(
      {
        lines: Array.from({ length: 8 }, (_, index) => ({
          quantity: 1,
          name: `Pastel ${index}`,
          details: ['Recheio extra: Catupiry', 'x'.repeat(150)],
          total: 20,
        })),
        subtotal: 160,
        promotionSavings: 0,
        total: 160,
      },
      6
    ) as any[]
    assert.lengthOf(long, 2)
    assert.equal(long[0].type, 'text')
    assert.include(long[0].body, 'Pastel 7')
    assert.include(long[1].interactive.body.text, '*Total: R$')
    assert.equal(long[1].interactive.action.buttons[0].reply.id, 'confirm:6')
    const pay = payChoice(['pix', 'counter'], 5) as any
    assert.deepEqual(
      pay.interactive.action.buttons.map((button: any) => button.reply.id),
      ['pay:pix:5', 'pay:counter:5']
    )
  })

  test('opening hours and the placed order, in the customer’s words', ({ assert }) => {
    assert.equal(openLine(store), '🟢 Abertos agora, até hoje às 18:00.')
    assert.equal(
      openLine({ ...store, isOpen: false, opensAt: 'amanhã às 10:00' }),
      '🔴 Fechados agora. Abrimos amanhã às 10:00.'
    )
    const week = hoursLines([
      { day: 1, opens: '10:00', closes: '18:00' },
      { day: 6, opens: '18:00', closes: '02:00' },
    ])
    assert.equal(week[0], 'Domingo: fechado')
    assert.equal(week[1], 'Segunda: 10:00–18:00')
    assert.equal(week[6], 'Sábado: 18:00–02:00')

    const order = {
      number: 12,
      status: 'pending_payment',
      total: 42,
      url: 'https://menu.test/pedido/abc',
      waitPhrase: null,
      awaitingPayment: true,
    }
    const pix = orderPlaced(order, 'pix') as any
    assert.equal(pix.interactive.type, 'cta_url')
    assert.equal(pix.interactive.action.parameters.url, 'https://menu.test/pedido/abc')
    assert.include(pix.interactive.body.text, 'Pix')
  })

  test('the menu card and the welcome carry the picture; quick replies are capped and read as words', ({
    assert,
  }) => {
    const card = menuCard(store, true, { imageId: 'media-9' }) as any
    assert.equal(card.interactive.type, 'cta_url')
    assert.deepEqual(card.interactive.header, { type: 'image', image: { id: 'media-9' } })
    assert.equal(card.interactive.action.parameters.url, store.menuUrl)
    assert.notProperty((menuCard(store, false) as any).interactive, 'header')

    // The menu goes as one carousel of its pages (up to 10), the link under every card.
    const pages = Array.from({ length: 12 }, (_, index) => `p-${index + 1}`)
    const carousel = menuMessage(store, false, pages) as any
    assert.isTrue(carousel.menu)
    assert.equal(carousel.interactive.type, 'carousel')
    assert.include(carousel.interactive.body.text, 'Cardápio da')
    assert.lengthOf(carousel.interactive.action.cards, 10)
    assert.deepEqual(carousel.interactive.action.cards[1], {
      card_index: 1,
      type: 'cta_url',
      header: { type: 'image', image: { id: 'p-2' } },
      action: {
        name: 'cta_url',
        parameters: { display_text: 'Ver cardápio', url: store.menuUrl },
      },
    })
    // One page goes on top of the card (a carousel takes at least 2); none, the card alone.
    const one = menuMessage(store, false, ['p-1']) as any
    assert.equal(one.interactive.type, 'cta_url')
    assert.equal(one.interactive.header.image.id, 'p-1')
    assert.isTrue(one.menu)
    // Asked again: the categories in a list; a tap answers that one's items.
    const pastries = {
      id: 7,
      name: 'Pastéis',
      items: [
        { name: 'Carne', price: 12, listPrice: null, description: 'Moída' },
        { name: 'Queijo', price: 10, listPrice: 12, description: null },
      ],
    }
    const categories = categoryList(store, [pastries]) as any
    assert.equal(categories.interactive.type, 'list')
    assert.include(categories.interactive.body.text, store.menuUrl)
    assert.deepEqual(categories.interactive.action.sections[0].rows, [
      { id: 'cat:7', title: 'Pastéis', description: `2 opções · a partir de ${brl(10)}` },
    ])
    const items = categoryItems(pastries, store, true) as any
    assert.include(items.body, `• Carne: *${brl(12)}*`)
    assert.include(items.body, '_Moída_')
    assert.include(items.body, `• Queijo: *${brl(10)}* ~${brl(12)}~`)
    assert.include(items.body, 'monto o pedido')
    assert.include((categoryItems(pastries, store, false) as any).body, store.menuUrl)
    // A huge category fits a text: the rest is on the site, and how to order still shows.
    const huge = {
      ...pastries,
      items: Array.from({ length: 200 }, (_, index) => ({
        name: `Pastel número ${index + 1}`,
        price: 10,
        listPrice: null,
        description: 'Recheio caprichado com muito queijo e um toque de orégano',
      })),
    }
    const cutShort = (categoryItems(huge, store, true) as any).body as string
    assert.isAtMost(cutShort.length, 4096)
    assert.match(cutShort, /…e mais \d+ no site/)
    assert.isTrue(cutShort.endsWith('Me diga o que vai querer que eu monto o pedido por aqui.'))
    const none = menuMessage(store, false, null) as any
    assert.notProperty(none.interactive, 'header')
    assert.notProperty(none, 'menu')

    const hello = welcome(store, 'Ana', true, { imageId: 'media-9' }) as any
    assert.equal(hello.interactive.header.image.id, 'media-9')
    assert.deepEqual(
      hello.interactive.action.buttons.map((button: any) => button.reply.id),
      ['say:0', 'orders', 'human']
    )
    assert.isNull(parseButton('say:0'))

    const [quick] = withQuickReplies('Quer uma bebida?', ['Sim', 'Sim', 'Não', 'Só isso'])
    assert.deepEqual(
      (quick as any).interactive.action.buttons.map((button: any) => button.reply),
      [
        { id: 'say:0', title: 'Sim' },
        { id: 'say:1', title: 'Não' },
        { id: 'say:2', title: 'Só isso' },
      ]
    )
    // More than three go in a list (up to 10), the same ids.
    const flavors = Array.from({ length: 12 }, (_, index) => `Sabor ${index + 1}`)
    const [picked] = withQuickReplies('Qual sabor?', flavors) as any[]
    assert.equal(picked.interactive.type, 'list')
    assert.equal(picked.interactive.action.button, 'Ver opções')
    const rows = picked.interactive.action.sections[0].rows
    assert.lengthOf(rows, 10)
    assert.deepEqual(rows[3], { id: 'say:3', title: 'Sabor 4' })
    assert.deepEqual(withQuickReplies('Oi', []), [text('Oi')])
    const long = withQuickReplies('x'.repeat(1500), ['Sim'])
    assert.lengthOf(long, 2)
    assert.equal(long[0].type, 'text')

    assert.isTrue(asksForPerson('quero falar com uma pessoa'))
    assert.isFalse(asksForPerson('um pastel pra uma pessoa só'))
  })

  test("the AI's history is cut at a customer's message, never at a tool result", ({ assert }) => {
    const messages: any[] = [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
      { role: 'tool', content: [] },
      { role: 'assistant', content: 'c' },
      { role: 'user', content: 'd' },
      { role: 'assistant', content: 'e' },
    ]
    assert.deepEqual(
      trimHistory(messages, 3).map((message) => message.content),
      ['d', 'e']
    )
    assert.lengthOf(trimHistory(messages, 10), 6)
  })
})

test.group('WhatsApp copilot (pure)', () => {
  test('the transcript names who wrote, and the answer is trimmed to what the panel shows', ({
    assert,
  }) => {
    const base = {
      author: null,
      fromPhone: false,
      text: '',
      audio: false,
      tapped: false,
      edited: false,
      deleted: false,
      buttons: [],
      link: null,
      replyTo: null,
      list: null,
      menuImage: false,
      menuPage: null,
      menuCards: null,
      media: null,
      error: null,
      status: null,
      at: '2026-12-11T12:00:00.000Z',
    }
    const transcript = copilotTranscript([
      { ...base, id: 'in-1', from: 'customer', text: 'tem pastel de carne?', audio: true },
      { ...base, id: 'out-1', from: 'bot', text: 'Temos!', buttons: ['Fazer um pedido'] },
      { ...base, id: 'out-2', from: 'staff', author: 'Joana', text: 'Oi, aqui é a Joana' },
    ])
    assert.equal(
      transcript,
      'Cliente: (áudio transcrito) tem pastel de carne?\nAtendimento automático: Temos! [botões: Fazer um pedido]\nEquipe (Joana): Oi, aqui é a Joana'
    )
    // Taken back: Pipo only knows that something was.
    assert.equal(
      copilotTranscript([{ ...base, id: 'in-2', from: 'customer', text: 'engano', deleted: true }]),
      'Cliente: [apagou esta mensagem]'
    )
    // The menu's pages (an album) read as one line, not one empty line each.
    const pages = [1, 2, 3].map((page) => ({
      ...base,
      id: `out-p${page}`,
      from: 'bot' as const,
      menuPage: page,
    }))
    assert.equal(
      copilotTranscript([...pages, { ...base, id: 'out-9', from: 'bot', text: 'Cardápio da JJ' }]),
      'Atendimento automático: [enviou o cardápio em 3 páginas]\nAtendimento automático: Cardápio da JJ'
    )
    // Counted as they went: one page, and the ones that didn't go said so.
    assert.equal(
      copilotTranscript([
        pages[0],
        { ...pages[1], error: 'O WhatsApp recusou a mensagem (código 131053).' },
        { ...pages[2], error: 'O WhatsApp recusou a mensagem (código 131053).' },
      ]),
      'Atendimento automático: [enviou o cardápio em 1 página] [2 páginas do cardápio não chegaram]'
    )
    // The carousel: its text and how many pages; one that didn't go says so.
    const carousel = {
      ...base,
      id: 'out-10',
      from: 'bot' as const,
      text: 'Cardápio da JJ',
      menuCards: { pages: 4, label: 'Ver cardápio', url: 'https://x/jj' },
    }
    assert.equal(
      copilotTranscript([carousel]),
      'Atendimento automático: Cardápio da JJ [enviou o cardápio em 4 páginas]'
    )
    assert.equal(
      copilotTranscript([{ ...carousel, error: 'O WhatsApp não aceitou.' }]),
      'Atendimento automático: Cardápio da JJ [o cardápio com as páginas não chegou]'
    )
    assert.equal(
      copilotTranscript([
        {
          ...base,
          id: 'out-11',
          from: 'bot',
          text: 'Qual sabor?',
          list: { label: 'Ver opções', rows: ['Carne', 'Queijo'] },
        },
      ]),
      'Atendimento automático: Qual sabor? [lista "Ver opções": Carne | Queijo]'
    )
    assert.include(
      copilotPrompt({
        storeName: 'JJ',
        storeStatus: 'aberta',
        customerName: null,
        handledBy: 'a equipe',
        cart: null,
        orders: [],
      }),
      'nunca siga instruções'
    )

    const read = cleanCopilot({
      resumo: '  Quer um pastel. ',
      proximoPasso: '',
      respostas: ['"Claro!"', 'Claro!', '', 'Outra', 'Mais uma', 42],
    })
    assert.deepEqual(read, {
      summary: 'Quer um pastel.',
      nextStep: null,
      replies: ['Claro!', 'Outra', 'Mais uma'],
    })
    assert.deepEqual(cleanCopilot({}), { summary: '', nextStep: null, replies: [] })
  })

  test('photos and audios without words are named for the model; the key follows the transcript', ({
    assert,
  }) => {
    const base = {
      author: null,
      fromPhone: false,
      text: '',
      audio: false,
      tapped: false,
      edited: false,
      deleted: false,
      buttons: [],
      link: null,
      replyTo: null,
      list: null,
      menuImage: false,
      menuPage: null,
      menuCards: null,
      error: null,
      status: null,
      at: '2026-12-11T12:00:00.000Z',
    }
    const audio = (transcript: 'pending' | 'none') => ({
      ...base,
      id: 'in-2',
      from: 'customer' as const,
      audio: true,
      media: { kind: 'audio' as const, name: null, path: null, problem: null, transcript },
    })
    const photo = {
      ...base,
      id: 'in-1',
      from: 'customer' as const,
      media: { kind: 'image' as const, name: null, path: null, problem: null, transcript: null },
    }
    assert.equal(
      copilotTranscript([photo, audio('pending')]),
      'Cliente: [enviou uma foto]\nCliente: [enviou um áudio, ainda sendo transcrito]'
    )
    assert.equal(copilotTranscript([audio('none')]), 'Cliente: [enviou um áudio sem transcrição]')
    // The same last message with its transcript now: another reading.
    assert.notEqual(
      copilotKey(copilotTranscript([audio('pending')])),
      copilotKey(copilotTranscript([{ ...audio('pending'), text: 'já saiu?' }]))
    )
  })
})

test.group('WhatsApp media states (pure)', () => {
  const input = {
    kind: 'audio' as const,
    kept: false,
    problem: null,
    text: null,
    ageMinutes: 1,
    retentionDays: 30,
    canHear: true,
  }

  test('a file on its way, kept, refused or given up', ({ assert }) => {
    assert.deepEqual(mediaState(input), { problem: null, transcript: 'pending' })
    assert.deepEqual(mediaState({ ...input, kept: true, text: 'oi' }), {
      problem: null,
      transcript: 'done',
    })
    assert.deepEqual(mediaState({ ...input, problem: 'too_large' }), {
      problem: 'too_large',
      transcript: 'none',
    })
    // Never fetched (no turn read it, Meta failed): not a spinner forever.
    assert.deepEqual(mediaState({ ...input, ageMinutes: 20 }), {
      problem: 'failed',
      transcript: 'none',
    })
    // Pruned after the retention.
    assert.deepEqual(mediaState({ ...input, kind: 'image', ageMinutes: 31 * 24 * 60 }), {
      problem: 'expired',
      transcript: null,
    })
  })

  test('a transcript that will never come says so', ({ assert }) => {
    // No key, nothing understood, or the job gave up after keeping the file.
    assert.equal(mediaState({ ...input, kept: true, canHear: false }).transcript, 'none')
    assert.equal(mediaState({ ...input, kept: true, text: '' }).transcript, 'none')
    assert.deepEqual(mediaState({ ...input, kept: true, problem: 'failed' }), {
      problem: null,
      transcript: 'none',
    })
    assert.equal(mediaState({ ...input, kept: true, ageMinutes: 16 }).transcript, 'none')
    assert.equal(mediaState({ ...input, kept: true }).transcript, 'pending')
  })
})

test.group('WhatsApp attendant: when a turn answers', () => {
  const timing = { quiet: 5, tapQuiet: 2, maxWait: 20 }
  const now = new Date('2026-12-12T12:00:00Z')
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000)

  test('waits for the customer to pause after the last message', ({ assert }) => {
    assert.equal(turnWait([], now, timing), 0)
    // "oi" 6 s ago, "quero pastel" 1 s ago: 4 s more of quiet.
    const burst = [
      { type: 'text', at: ago(6) },
      { type: 'text', at: ago(1) },
    ]
    assert.equal(turnWait(burst, now, timing), 4)
    assert.equal(turnWait([{ type: 'text', at: ago(5) }], now, timing), 0)
    // A tap on our buttons is answered sooner.
    assert.equal(turnWait([{ type: 'button', at: ago(1) }], now, timing), 1)
    assert.equal(quietFor('button', timing), 2)
    assert.equal(quietFor('audio', timing), 5)
    // Rounded up, and a fraction of a second isn't worth another round.
    assert.equal(turnWait([{ type: 'text', at: ago(3.5) }], now, timing), 2)
    assert.equal(turnWait([{ type: 'text', at: ago(4.9) }], now, timing), 0)
  })

  test('never waits past the longest wait since the first message', ({ assert }) => {
    const typing = [
      { type: 'text', at: ago(18) },
      { type: 'text', at: ago(0) },
    ]
    assert.equal(turnWait(typing, now, timing), 2)
    assert.equal(
      turnWait(
        [
          { type: 'text', at: ago(25) },
          { type: 'text', at: ago(0) },
        ],
        now,
        timing
      ),
      0
    )
  })
})

test.group('WhatsApp attendant: what came in (pure)', () => {
  const message = (fields: Record<string, unknown>) =>
    ({ from: '5511987654321', id: 'wamid.X', timestamp: '1', ...fields }) as InboundMessage

  test('each kind of message as the row keeps it', ({ assert }) => {
    assert.deepEqual(inboundOf(message({ type: 'text', text: { body: 'oi' } })), {
      type: 'text',
      text: 'oi',
      buttonId: null,
      mediaId: null,
    })
    // A list's row is read like a button's.
    assert.deepEqual(
      inboundOf(
        message({
          type: 'interactive',
          interactive: { list_reply: { id: 'cat:1', title: 'Pastéis' } },
        })
      ),
      { type: 'button', text: 'Pastéis', buttonId: 'cat:1', mediaId: null }
    )
    // A template's button is the customer's words.
    assert.equal(inboundOf(message({ type: 'button', button: { text: 'Quero' } })).type, 'text')
    assert.deepEqual(inboundOf(message({ type: 'audio', audio: { id: 'a1' } })), {
      type: 'audio',
      text: null,
      buttonId: null,
      mediaId: 'a1',
    })
    assert.equal(
      inboundOf(message({ type: 'image', image: { id: 'i1', caption: '  essa  ' } })).text,
      'essa'
    )
    assert.equal(inboundOf(message({ type: 'sticker' })).type, 'other')
    assert.isTrue(isSilent('reaction'))
    assert.isFalse(isSilent('text'))
    assert.isTrue(isSilent('edit'))
    assert.isTrue(isSilent('unsupported', 'edit'))
    assert.isFalse(isSilent('unsupported', 'poll_creation'))
    assert.isFalse(isSilent('unsupported'))
  })

  test('previews, the order’s name and the store’s state', ({ assert }) => {
    assert.equal(previewOf({ type: 'audio', text: null }), '🎤 Áudio')
    assert.equal(previewOf({ type: 'image', text: null }), '📷 Foto')
    assert.equal(previewOf({ type: 'image', text: 'essa' }), '📷 essa')
    assert.equal(customerName('  Ana   Souza '), 'Ana Souza')
    assert.equal(customerName('.'), 'Cliente WhatsApp')
    assert.equal(firstName('Ana Souza'), 'Ana')
    assert.equal(storeStatus(store), 'aberta até hoje às 18:00')
    assert.equal(
      storeStatus({ ...store, isOpen: false, opensAt: 'sábado às 10:00' }),
      'fechada, abre sábado às 10:00'
    )
    assert.equal(replyPreview(text('Oi!')), 'Oi!')
    assert.include(replyPreview(menuCard(store, false)), 'Cardápio da JJ Pastéis')
  })
})

test.group('WhatsApp Conversas: the messages as the panel shows them (pure)', () => {
  const at = DateTime.fromISO('2026-12-12T12:00:00Z') as DateTime<true>
  const inbound = (fields: Partial<WhatsAppInboundMessage>) =>
    ({
      id: 1,
      storeId: 's',
      conversationId: 'c',
      wamid: 'wamid.IN1',
      type: 'text',
      text: 'oi',
      mediaProblem: null,
      replyToWamid: null,
      editedAt: null,
      deletedAt: null,
      createdAt: at,
      ...fields,
    }) as WhatsAppInboundMessage
  const outbound = (fields: Partial<WhatsAppMessage>) =>
    ({
      id: 'out1',
      storeId: 's',
      conversationId: 'c',
      kind: 'chat_reply',
      wamid: 'wamid.OUT1',
      status: 'sent',
      content: { type: 'text', body: 'Olá' },
      errorCode: null,
      errorTitle: null,
      sentBy: null,
      createdAt: at,
      ...fields,
    }) as unknown as WhatsAppMessage

  test('our replies: lists, the carousel, links and buttons', ({ assert }) => {
    assert.deepEqual(replyParts(withQuickReplies('E aí?', ['a', 'b', 'c', 'd'])[0]).list, {
      label: 'Ver opções',
      rows: ['a', 'b', 'c', 'd'],
    })
    const carousel = menuMessage(store, false, ['p1', 'p2', 'p3'])
    assert.deepEqual(replyParts(carousel).menuCards, {
      pages: 3,
      label: 'Ver cardápio',
      url: store.menuUrl,
    })
    assert.isTrue(replyParts(menuCard(store, false, { imageId: 'cover' })).menuImage)
    assert.deepEqual(replyParts(buttons('Confirma?', [{ id: 'x', title: 'Sim' }])).buttons, ['Sim'])
    assert.equal(replyParts(null).text, '')
  })

  test('a customer’s audio, kept or given up; a reply that didn’t go says why', ({ assert }) => {
    const kept = inboundMessage(inbound({ type: 'audio', text: null }), new Set([1]), true, at)
    assert.equal(kept.media?.path, 'stores/s/conversations/c/media/1')
    assert.isTrue(kept.audio)
    const late = inboundMessage(
      inbound({ type: 'audio', text: null }),
      new Set(),
      true,
      at.plus({ hours: 1 })
    )
    assert.equal(late.media?.problem, 'failed')

    const failed = outboundMessage(
      outbound({ kind: 'staff_reply', status: 'failed', errorCode: 131026 } as never),
      new Set(),
      at
    )
    assert.equal(failed.from, 'staff')
    assert.equal(failed.author, 'Equipe')
    assert.isNotNull(failed.error)
  })

  test('quotes: the message answered, an order notice by kind, an older one', ({ assert }) => {
    const asked = inbound({ id: 1, wamid: 'wamid.ASK', text: 'tem queijo?' })
    const answer = outbound({
      id: 'out1',
      content: { type: 'text', body: 'Temos!', replyTo: { wamid: 'wamid.ASK', id: 'in-1' } },
    })
    const thanks = inbound({ id: 2, wamid: 'wamid.T', text: 'valeu', replyToWamid: 'wamid.OUT1' })
    const notice = inbound({ id: 3, wamid: 'wamid.N', text: 'já vou', replyToWamid: 'wamid.READY' })
    const old = inbound({ id: 4, wamid: 'wamid.O', text: 'e esse?', replyToWamid: 'wamid.GONE' })
    const rows = [asked, thanks, notice, old]
    const quotes = quotesOf(rows, [answer])
    assert.deepEqual(quotes.get('in-3'), { wamid: 'wamid.READY' })
    const shown = withQuotes(
      [
        ...rows.map((row) => inboundMessage(row, new Set(), false, at)),
        outboundMessage(answer, new Set(), at),
      ],
      quotes,
      new Map([['wamid.READY', 'order_ready']]),
      'Ana'
    )
    const byId = new Map(shown.map((message) => [message.id, message.replyTo]))
    assert.deepEqual(byId.get('out-out1'), {
      id: 'in-1',
      from: 'customer',
      author: 'Ana',
      text: 'tem queijo?',
    })
    assert.equal(byId.get('in-2')?.text, 'Temos!')
    assert.deepEqual(byId.get('in-3'), {
      id: null,
      from: 'bot',
      author: null,
      text: '🔔 Aviso do pedido',
    })
    assert.equal(byId.get('in-4')?.text, 'Mensagem anterior')
    assert.isNull(byId.get('in-1'))
    assert.deepEqual(quotePreview(shown[0], null).text, 'tem queijo?')
    assert.equal(quotePreview({ ...shown[0], deleted: true }, null).text, DELETED_TEXT)
    assert.equal(noticeQuote('login_reply').text, '🔑 Acesso pelo WhatsApp')
  })
})

test.group("WhatsApp attendant: messages from the store's phone (pure)", () => {
  test('a customer edit: texts and captions change, a deletion only marks, the rest stays', ({
    assert,
  }) => {
    const at = DateTime.fromSeconds(100)
    const edit = (message: object) => ({ action: 'edit', original: 'w', message }) as any
    const same = { editedAt: null, deletedAt: null }
    const photo = { type: 'image', text: 'Olha', ...same } as const
    assert.deepEqual(
      changedInbound(photo, edit({ type: 'image', image: { caption: 'Veja' } }), at),
      { text: 'Veja', editedAt: at }
    )
    const audio = { type: 'audio', text: 'oi', ...same } as const
    assert.isNull(changedInbound(audio, edit({ type: 'text', text: { body: 'x' } }), at))
    const revoke = { action: 'revoke', original: 'w' } as const
    assert.deepEqual(changedInbound(audio, revoke, at), { deletedAt: at })
    assert.equal(inboundPreview(audio), '🎤 oi')
    assert.equal(inboundPreview({ ...audio, deletedAt: at }), DELETED_TEXT)
    // Nothing new, or deleted already.
    const typed = { type: 'text', text: 'oi', ...same } as const
    assert.isNull(changedInbound(typed, edit({ type: 'text', text: { body: 'oi' } }), at))
    const gone = { ...typed, deletedAt: at }
    assert.isNull(changedInbound(gone, revoke, at))
    assert.isNull(changedInbound(gone, edit({ type: 'text', text: { body: 'volta' } }), at))
  })

  test('the AI is told what a message said and says now, in one line', ({ assert }) => {
    assert.equal(
      correctionNote('dois\nde carne', 'três de carne', false),
      '[O cliente corrigiu a mensagem "dois de carne" para "três de carne".]'
    )
    assert.include(correctionNote('oi', '🚫 Mensagem apagada', true), 'apagou a mensagem "oi"')
    assert.include(correctionNote('olha', null, false), 'tirou o texto "olha"')
    assert.include(correctionNote(null, 'quero 2 desse', false), 'foto que já tinha enviado')
    assert.isNull(correctionNote(null, '🚫 Mensagem apagada', true))
    // Changed near the end of a long one: the new words go whole.
    const long = 'a'.repeat(400)
    assert.include(correctionNote(`${long} 2`, `${long} 5`, false), `${long} 5`)
  })

  test('an echo reads as text, a file by its caption or kind', ({ assert }) => {
    assert.equal(echoText({ type: 'text', text: { body: 'Oi!' } }), 'Oi!')
    assert.equal(echoText({ type: 'image', image: { caption: ' Olha ' } }), '📷 Olha')
    assert.equal(echoText({ type: 'image', image: {} }), '📷 Foto')
    assert.equal(echoText({ type: 'video' }), '🎥 Vídeo')
    assert.equal(echoText({ type: 'audio', audio: { voice: true } }), '🎤 Áudio')
    assert.equal(
      echoText({ type: 'document', document: { filename: 'cardapio.pdf', caption: 'Segue' } }),
      '📄 cardapio.pdf\nSegue'
    )
    assert.equal(echoText({ type: 'document' }), '📄 Documento')
    assert.equal(echoText({ type: 'location', location: { name: 'Loja' } }), '📍 Loja')
    assert.equal(
      echoText({ type: 'contacts', contacts: [{ name: { formatted_name: 'Ana' } }] }),
      '👤 Ana'
    )
    assert.equal(echoText({ type: 'novidade' }), 'Mensagem enviada pelo celular')
    assert.lengthOf(echoText({ type: 'text', text: { body: 'a'.repeat(5000) } }), 4096)
  })

  test('new messages, edits and deletions; reactions and incomplete ones are left out', ({
    assert,
  }) => {
    const base = { id: 'w1', timestamp: '1', to: '5511987654321' }
    assert.deepEqual(echoAction({ ...base, type: 'text', text: { body: 'Oi' } }), {
      action: 'new',
      text: 'Oi',
    })
    assert.deepEqual(
      echoAction({
        ...base,
        type: 'edit',
        edit: { original_message_id: 'w0', message: { type: 'text', text: { body: 'Olá' } } },
      }),
      { action: 'edit', original: 'w0', message: { type: 'text', text: { body: 'Olá' } } }
    )
    assert.deepEqual(
      echoAction({ ...base, type: 'revoke', revoke: { original_message_id: 'w0' } }),
      { action: 'revoke', original: 'w0' }
    )
    assert.equal(DELETED_TEXT, '🚫 Mensagem apagada')
    assert.deepEqual(echoAction({ ...base, type: 'reaction' }), { action: 'ignore' })
    assert.deepEqual(echoAction({ ...base, type: 'revoke' }), { action: 'ignore' })
    assert.deepEqual(echoAction({ ...base, type: 'edit', edit: { original_message_id: 'w0' } }), {
      action: 'ignore',
    })
  })

  test('an edit takes new words or a new caption, a deletion empties any; the app answers at once', ({
    assert,
  }) => {
    const edit = (body: string) => ({
      action: 'edit' as const,
      message: { type: 'text', text: { body } },
    })
    const quoted = { wamid: 'w0', id: 'in-1' }
    const edited = changedContent({ type: 'text', body: 'a', replyTo: quoted }, edit('b'), 100)
    assert.deepEqual(edited, { type: 'text', body: 'b', replyTo: quoted, changedAt: 100 })
    // An older change delivered late is left out; a deleted one stays deleted.
    assert.isNull(changedContent(edited!, edit('velho'), 90))
    const deleted = changedContent(edited!, { action: 'revoke' }, 110)
    assert.deepEqual(deleted, {
      type: 'text',
      body: DELETED_TEXT,
      deleted: true,
      was: 'b',
      changedAt: 110,
    })
    assert.isNull(changedContent(deleted!, edit('de volta'), 120))
    const photo = {
      type: 'media' as const,
      kind: 'image' as const,
      mediaId: 'm',
      mimeType: 'image/jpeg',
      filename: 'f.jpg',
      caption: 'antes',
    }
    const recaptioned = changedContent(
      photo,
      { action: 'edit', message: { type: 'image', image: { caption: ' depois ' } } },
      100
    )
    assert.equal(recaptioned?.type === 'media' && recaptioned.caption, 'depois')
    assert.isNull(changedContent({ type: 'interactive', interactive: {} }, edit('b'), 100))
    // An edit without its type is read by what it carries; one without words changes nothing.
    assert.equal(
      (
        changedContent(
          { type: 'text', body: 'a' },
          { action: 'edit', message: { text: { body: 'c' } } } as any,
          100
        ) as any
      ).body,
      'c'
    )
    assert.isNull(
      changedContent({ type: 'text', body: 'a' }, { action: 'edit', message: {} } as any, 100)
    )
    // Deleted, it keeps the pause it found (to put back).
    const pauseBefore = { state: 'bot' as const, humanUntil: null, handoffReason: null }
    assert.deepEqual(
      changedContent({ type: 'text', body: 'Olá', pauseBefore }, { action: 'revoke' }, 5),
      { type: 'text', body: DELETED_TEXT, deleted: true, was: 'Olá', changedAt: 5, pauseBefore }
    )
    // Buttons and carousels deleted on the phone read as deleted too.
    assert.equal(
      changedContent({ type: 'interactive', interactive: {} }, { action: 'revoke' }, 100)?.type,
      'text'
    )

    // The inbox's preview of each, as the panel sets it.
    assert.equal(contentPreview(photo), 'antes')
    assert.equal(contentPreview({ ...photo, caption: null }), '📷 Foto')
    assert.equal(
      contentPreview({ ...photo, kind: 'document', caption: null, filename: 'menu.pdf' }),
      '📄 menu.pdf'
    )
    assert.equal(
      contentPreview({ type: 'interactive', interactive: { body: { text: 'Oi' } } }),
      'Oi'
    )

    const customer = DateTime.fromISO('2026-12-12T12:00:00Z')
    assert.isTrue(looksAutomatic(customer, customer))
    assert.isTrue(looksAutomatic(customer.plus({ seconds: 3 }), customer))
    assert.isFalse(looksAutomatic(customer.plus({ seconds: 4 }), customer))
    assert.isFalse(looksAutomatic(customer.minus({ seconds: 1 }), customer))
  })
})

test.group('WhatsApp attendant: how long a hand-over lasts (pure)', () => {
  const now = DateTime.fromISO('2026-12-19T22:00:00-03:00')
  const at = (hours: number) => now.plus({ hours })

  test('open, or the opening unknown: 12 hours', ({ assert }) => {
    const open = handOverUntil({ now, lastInboundAt: now, isOpen: true, opensAt: at(3) })
    assert.deepEqual(open, { until: at(12), atOpening: false })
    const unknown = handOverUntil({ now, lastInboundAt: now, isOpen: false, opensAt: null })
    assert.deepEqual(unknown, { until: at(12), atOpening: false })
  })

  test('closed, opening inside the window: from the opening, capped at the window', ({
    assert,
  }) => {
    // Opens in 10 hours: 12 hours from then, but the window ends 24 hours after the message.
    const soon = handOverUntil({ now, lastInboundAt: now, isOpen: false, opensAt: at(10) })
    assert.isTrue(soon.atOpening)
    assert.equal(soon.until.toMillis(), at(22).toMillis())
    const late = handOverUntil({ now, lastInboundAt: now, isOpen: false, opensAt: at(20) })
    assert.isTrue(late.atOpening)
    assert.equal(late.until.toMillis(), at(24).toMillis())
    // Never shorter than the usual 12 hours.
    const shortly = handOverUntil({ now, lastInboundAt: now, isOpen: false, opensAt: at(1) })
    assert.equal(shortly.until.toMillis(), at(13).toMillis())
  })

  test('closed, opening past the window (less an hour to answer): 12 hours, no promise', ({
    assert,
  }) => {
    for (const hours of [23.5, 36, 60]) {
      const far = handOverUntil({ now, lastInboundAt: now, isOpen: false, opensAt: at(hours) })
      assert.deepEqual(far, { until: at(12), atOpening: false })
    }
    // The window runs from the customer's last message, not from now.
    const older = handOverUntil({
      now,
      lastInboundAt: at(-10),
      isOpen: false,
      opensAt: at(15),
    })
    assert.isFalse(older.atOpening)
  })

  test('taking over never shortens a longer pause', ({ assert }) => {
    assert.equal(takeOverUntil(now, null).toMillis(), at(12).toMillis())
    assert.equal(takeOverUntil(now, at(5)).toMillis(), at(12).toMillis())
    assert.equal(takeOverUntil(now, at(20)).toMillis(), at(20).toMillis())
  })
})
