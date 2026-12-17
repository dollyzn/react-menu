import { test } from '@japa/runner'
import type { UIMessage } from 'ai'
import {
  cleanSuggestion,
  keptSuggestions,
  suggestionsOf,
  suggestionsTranscript,
  waitsForApproval,
} from '#assistant/suggestions'

const message = (role: 'user' | 'assistant', parts: object[], metadata?: object) =>
  ({ id: 'm', role, parts, metadata }) as unknown as UIMessage

test.group('Assistant suggestions', () => {
  test('list markers and quotes go; a question starting with a number keeps it', ({ assert }) => {
    assert.equal(cleanSuggestion('1. "Quanto vendi ontem?"'), 'Quanto vendi ontem?')
    assert.equal(cleanSuggestion('- Pausa a coca'), 'Pausa a coca')
    assert.equal(cleanSuggestion('10 pastéis dão quanto?'), '10 pastéis dão quanto?')
  })

  test('three at most, without the empty and the too long', ({ assert }) => {
    assert.deepEqual(suggestionsOf(['', 'a'.repeat(91), 'um', 'dois', 'três', 'quatro']), [
      'um',
      'dois',
      'três',
    ])
  })

  test('a change waiting for approval, and the suggestions already kept', ({ assert }) => {
    const part = (state: string) => ({ type: 'tool-update_items', state })
    assert.isTrue(waitsForApproval(message('assistant', [part('approval-requested')])))
    assert.isFalse(waitsForApproval(message('assistant', [part('output-available')])))
    assert.isNull(keptSuggestions(message('assistant', [])))
    // None came last time: kept too, so it isn't asked again.
    assert.deepEqual(keptSuggestions(message('assistant', [], { suggestions: [] })), [])
  })

  test('the transcript has the last turns, tools by name and never their data', ({ assert }) => {
    const turns = [
      ...Array.from({ length: 5 }, (_, index) =>
        message('user', [{ type: 'text', text: `p${index}` }])
      ),
      message('assistant', [
        { type: 'reasoning', text: 'pensando' },
        { type: 'tool-orders_now', state: 'output-available', output: { secret: 'Ana' } },
        { type: 'text', text: 'Há 2 pedidos.' },
      ]),
      message('user', [{ type: 'text', text: 'x'.repeat(2000) }]),
    ]
    const lines = suggestionsTranscript(turns).split('\n\n')
    assert.lengthOf(lines, 6)
    assert.equal(lines[0], 'Pessoa: p1')
    assert.equal(lines[4], 'Assistente: [ferramenta orders_now] Há 2 pedidos.')
    assert.lengthOf(lines[5], 'Pessoa: '.length + 1500)
  })
})
