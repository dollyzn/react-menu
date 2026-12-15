import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import {
  answerReply,
  freeNotice,
  noticePayloads,
  parseNoticePayload,
  windowOpen,
} from '#whatsapp/notice_texts'
import { NOTICES, TEMPLATE_DEFINITIONS, TEMPLATES, templateComponents } from '#whatsapp/templates'

const ID = '6f1c2a8e-3b0d-4c55-9a51-2f0e7d1b9c42'
const facts = {
  customer: 'Ana',
  number: 42,
  store: 'JJ Pastéis',
  items: ['2x Pastel de Carne', '1x Coca-Cola'],
  total: 'R$ 36,00',
  wait: 'fica pronto em cerca de 20 minutos',
  trackingUrl: `https://loja.test/pedido/${ID}`,
}

test.group('WhatsApp notices asked first', () => {
  test('the quick replies send back the answer and the order; anything else is not ours', ({
    assert,
  }) => {
    const [yes, no] = noticePayloads(ID)
    assert.deepEqual(parseNoticePayload(yes), { answer: 'yes', orderId: ID })
    assert.deepEqual(parseNoticePayload(no), { answer: 'no', orderId: ID })
    for (const other of [
      null,
      '',
      'notices:maybe:' + ID,
      'notices:yes:not-a-uuid',
      `notices:yes:${ID}:extra`,
      `menu:yes:${ID}`,
    ]) {
      assert.isNull(parseNoticePayload(other), String(other))
    }
  })

  test('the window their tap opened: 24 hours less a margin', ({ assert }) => {
    const now = DateTime.fromISO('2026-12-15T12:00:00Z') as DateTime<true>
    assert.isFalse(windowOpen(null, now))
    assert.isTrue(windowOpen(now.minus({ hours: 22, minutes: 59 }), now))
    // An hour before Meta closes it: the send job's retries still fit.
    assert.isFalse(windowOpen(now.minus({ hours: 23 }), now))
  })

  test('free texts are laid out with line breaks; "recebido" is the question itself', ({
    assert,
  }) => {
    const yes = answerReply('yes', facts)
    assert.equal(yes.type, 'text')
    assert.include(
      (yes as { body: string }).body,
      '🧾 *Itens*\n• 2x Pastel de Carne\n• 1x Coca-Cola\n\n💰 *Total: R$ 36,00*'
    )
    const no = answerReply('no', facts) as unknown as { interactive: { type: string } }
    assert.equal(no.interactive.type, 'cta_url')

    const preparing = freeNotice('preparing', facts) as unknown as {
      interactive: { action: { parameters: { url: string } } }
    }
    assert.equal(preparing.interactive.action.parameters.url, facts.trackingUrl)
    for (const kind of ['ready', 'completed', 'cancelled'] as const) {
      const reply = freeNotice(kind, facts) as unknown as { type: string; body: string }
      assert.equal(reply.type, 'text')
      assert.include(reply.body, 'nº 42')
    }
    assert.isNull(freeNotice('received', facts))
  })

  test('the question is a template with two quick replies, and its plain fallback is created too', ({
    assert,
  }) => {
    const received = NOTICES.find((notice) => notice.kind === 'received')!
    assert.equal(received.name, TEMPLATES.ORDER_RECEIVED_ASK)
    assert.equal(received.fallback?.name, TEMPLATES.ORDER_RECEIVED)
    const created = TEMPLATE_DEFINITIONS.find(
      (definition) => definition.name === TEMPLATES.ORDER_RECEIVED_ASK
    )!.create('https://loja.test') as { components: { type: string; buttons?: unknown[] }[] }
    assert.deepEqual(
      created.components.find((component) => component.type === 'BUTTONS'),
      {
        type: 'BUTTONS',
        buttons: [
          { type: 'QUICK_REPLY', text: 'Sim, quero' },
          { type: 'QUICK_REPLY', text: 'Não, obrigado' },
        ],
      }
    )
    assert.isTrue(TEMPLATE_DEFINITIONS.some((d) => d.name === TEMPLATES.ORDER_RECEIVED))
    assert.lengthOf(
      templateComponents({ numero: '42' }, undefined, noticePayloads(ID)).filter(
        (component) => component.sub_type === 'quick_reply'
      ),
      2
    )
  })
})
