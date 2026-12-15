import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import {
  FOLLOW_TEXT,
  followPreview,
  followReply,
  isFollowRequest,
  noOrderReply,
  noticePreview,
  noticeReply,
  windowOpen,
} from '#whatsapp/notices'

const facts = {
  customer: 'Ana',
  number: 42,
  store: 'JJ Pastéis',
  items: ['2x Pastel de Carne', '1x Coca-Cola'],
  total: 'R$ 36,00',
  wait: 'fica pronto em cerca de 20 minutos',
  trackingUrl: 'https://loja.test/pedido/6f1c2a8e-3b0d-4c55-9a51-2f0e7d1b9c42',
}

const body = (reply: unknown) => (reply as { body: string }).body

test.group('WhatsApp order notices (followed by the customer)', () => {
  test('"Quero acompanhar meu pedido": the button\'s text or the same words typed, short only', ({
    assert,
  }) => {
    for (const yes of [
      FOLLOW_TEXT,
      'quero acompanhar o pedido',
      'Acompanhar pedido!',
      'QUERO ACOMPANHAR MEUS PEDIDOS',
      'oi, quero acompanhar meu pedido por favor',
    ]) {
      assert.isTrue(isFollowRequest(yes), yes)
    }
    // "para" is also "for": not a refusal.
    for (const yes of ['quero acompanhar meu pedido para retirar']) {
      assert.isTrue(isFollowRequest(yes), yes)
    }
    for (const no of [
      null,
      '',
      'quero fazer um pedido',
      'como acompanho?',
      'quero acompanhar meu pedido mas antes queria saber se vocês têm pastel de palmito hoje',
      'não quero acompanhar o pedido, quero cancelar',
      'parar de acompanhar meu pedido',
      'quero trocar o pedido que estou acompanhar',
    ]) {
      assert.isFalse(isFollowRequest(no), String(no))
    }
  })

  test('the window their message opened: 24 hours less an hour for the retries', ({ assert }) => {
    const now = DateTime.fromISO('2026-12-15T12:00:00Z') as DateTime<true>
    assert.isFalse(windowOpen(null, now))
    assert.isTrue(windowOpen(now.minus({ hours: 22, minutes: 59 }), now))
    assert.isFalse(windowOpen(now.minus({ hours: 23 }), now))
  })

  test('texts laid out with line breaks: the answer, none found, each notice', ({ assert }) => {
    const answer = followReply(facts)
    assert.equal(answer.type, 'text')
    assert.include(
      body(answer),
      '🧾 *Itens*\n• 2x Pastel de Carne\n• 1x Coca-Cola\n\n💰 *Total: R$ 36,00*\n🛍️ Retirada no balcão: fica pronto em cerca de 20 minutos.'
    )
    // Waiting for payment: no pickup time yet.
    assert.include(
      body(followReply({ ...facts, wait: null })),
      'Assim que o pagamento for aprovado'
    )
    assert.include(body(noOrderReply('JJ Pastéis')), 'Não encontrei nenhum pedido em andamento')
    // A long order: 11 lines and the rest counted, the pickup line kept.
    const many = Array.from({ length: 30 }, (_, i) => `1x Pastel de Carne Especial nº ${i + 1}`)
    const long = body(followReply({ ...facts, items: many }))
    assert.include(long, '• 1x Pastel de Carne Especial nº 11\n• +19 itens')
    assert.notInclude(long, 'nº 12')
    assert.include(long, 'Retirada no balcão')

    const preparing = noticeReply('preparing', facts) as unknown as {
      interactive: { type: string; action: { parameters: { url: string } } }
    }
    assert.equal(preparing.interactive.type, 'cta_url')
    assert.equal(preparing.interactive.action.parameters.url, facts.trackingUrl)
    for (const kind of ['ready', 'completed', 'cancelled'] as const) {
      const reply = noticeReply(kind, facts)
      assert.equal(reply.type, 'text')
      assert.include(body(reply), 'nº 42')
    }
  })

  test("the panel's previews: the text and the link button", ({ assert }) => {
    assert.deepEqual(noticePreview('preparing').button, 'Acompanhar pedido')
    assert.include(noticePreview('preparing').text, 'Já estamos preparando')
    assert.isNull(noticePreview('ready').button)
    assert.include(followPreview('Loja X').text, 'na Loja X')
  })
})
