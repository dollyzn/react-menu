import { test } from '@japa/runner'
import type { UIMessage } from 'ai'
import { DateTime } from 'luxon'
import AssistantFeedbackRating from '#enums/assistant_feedback_rating'
import AssistantFeedbackReason from '#enums/assistant_feedback_reason'
import {
  FEEDBACK_RETENTION_DAYS,
  MAX_KEPT_OUTPUT,
  answerFacts,
  feedbackChoice,
  feedbackSnapshot,
  ratedAnswer,
  snapshotCutoff,
  snapshotExpiry,
  toolsOf,
} from '#assistant/feedback'
import { businessDays, periodsOf, personRef } from '#assistant/insights'
import { grandTotal, totalsBy, type UsageRow } from '#assistant/usage'
import { refusalOf } from '#tests/helpers/errors'

const question: UIMessage = {
  id: 'q1',
  role: 'user',
  metadata: { context: '<contexto>Loja: X</contexto>' },
  parts: [
    { type: 'text', text: 'Quanto vendi ontem?' },
    { type: 'file', mediaType: 'image/png', url: 'data:image/png;base64,AAAA' },
  ],
}

const answer: UIMessage = {
  id: 'a1',
  role: 'assistant',
  metadata: {
    model: 'openai:gpt-test',
    effort: 'deep',
    page: 'Relatórios',
    promptVersion: 'abc12345',
    suggestions: ['E hoje?'],
    usage: { used: 3, limit: 200, tokens: { input: 1, output: 1, reasoning: 0, cachedInput: 0 } },
    tokens: { input: 10, output: 5, reasoning: 0, cachedInput: 0 },
  },
  parts: [
    { type: 'reasoning', text: 'Vou ver', providerMetadata: { openai: { encrypted: 'xyz' } } },
    {
      type: 'tool-sales_summary',
      toolCallId: 't1',
      state: 'output-available',
      input: {},
      output: { total: 10 },
    },
    {
      type: 'tool-sales_summary',
      toolCallId: 't2',
      state: 'output-available',
      input: {},
      output: { rows: 'x'.repeat(MAX_KEPT_OUTPUT + 1) },
    },
    { type: 'data-approval', id: 't3', data: { kind: 'x', state: { secret: 1 } } },
    { type: 'tool-item_sales', toolCallId: 't4', state: 'output-available', input: {}, output: [] },
    { type: 'text', text: 'Você vendeu **R$ 10**.' },
  ] as UIMessage['parts'],
}

test.group('Assistant feedback rules', () => {
  test('only answers of the conversation are rated', ({ assert }) => {
    const messages = [question, answer]
    assert.equal(ratedAnswer(messages, 'a1'), 1)
    assert.equal(
      refusalOf(() => ratedAnswer(messages, 'nope')),
      'E_NOT_FOUND'
    )
    assert.equal(
      refusalOf(() => ratedAnswer(messages, 'q1')),
      'E_NOT_AN_ANSWER'
    )
  })

  test('a 👍 has no reasons; a 👎 names each reason once', ({ assert }) => {
    assert.deepEqual(
      feedbackChoice(AssistantFeedbackRating.UP, [AssistantFeedbackReason.SLOW], '  ótimo '),
      { rating: 'up', reasons: [], comment: 'ótimo' }
    )
    assert.deepEqual(
      feedbackChoice(
        AssistantFeedbackRating.DOWN,
        [AssistantFeedbackReason.SLOW, AssistantFeedbackReason.SLOW, AssistantFeedbackReason.OTHER],
        '   '
      ),
      { rating: 'down', reasons: ['slow', 'other'], comment: null }
    )
  })

  test('the snapshot keeps what was seen, without files, provider data or huge outputs', ({
    assert,
  }) => {
    const snapshot = feedbackSnapshot([question, answer], 1)
    assert.equal(snapshot.question, 'Quanto vendi ontem?')
    assert.equal(snapshot.questionFiles, 1)
    const kept = JSON.stringify(snapshot)
    assert.notInclude(kept, '<contexto>')
    assert.notInclude(kept, 'base64')
    assert.notInclude(kept, 'encrypted')
    assert.notInclude(kept, 'secret')
    assert.notInclude(kept, 'xxxxxxxxxx')
    const parts = snapshot.answer as Record<string, any>[]
    assert.deepEqual(parts[1].output, { total: 10 })
    assert.equal(parts[2].state, 'output-error')
    assert.isUndefined(parts[2].output)
    assert.deepEqual(parts[3].data, { kind: 'x' })
    // What the person saw of the answer's metadata, not the store's usage or follow-ups.
    assert.deepEqual(snapshot.metadata, {
      model: 'openai:gpt-test',
      effort: 'deep',
      page: 'Relatórios',
      promptVersion: 'abc12345',
      tokens: { input: 10, output: 5, reasoning: 0, cachedInput: 0 },
    })
  })

  test('an answer without a question before it still has a snapshot', ({ assert }) => {
    const snapshot = feedbackSnapshot([answer], 0)
    assert.isNull(snapshot.question)
    assert.equal(snapshot.questionFiles, 0)
  })

  test('what answered: model, effort, screen, prompt version and tools once each', ({ assert }) => {
    assert.deepEqual(toolsOf(answer), ['sales_summary', 'item_sales'])
    assert.deepEqual(answerFacts(answer), {
      model: 'openai:gpt-test',
      effort: 'deep',
      page: 'Relatórios',
      promptVersion: 'abc12345',
      tools: ['sales_summary', 'item_sales'],
    })
    assert.deepEqual(answerFacts({ id: 'old', role: 'assistant', parts: [] }), {
      model: null,
      effort: null,
      page: null,
      promptVersion: null,
      tools: [],
    })
  })

  test('the answer is kept for 180 days', ({ assert }) => {
    const rated = DateTime.fromISO('2026-06-01T12:00:00Z')
    assert.equal(FEEDBACK_RETENTION_DAYS, 180)
    assert.equal(snapshotExpiry(rated).toISODate(), '2026-11-28')
    assert.isTrue(snapshotCutoff(DateTime.fromISO('2026-11-29T12:00:00Z')) > rated)
    assert.isFalse(snapshotCutoff(DateTime.fromISO('2026-11-27T12:00:00Z')) > rated)
  })
})

test.group('Assistant usage per person', () => {
  const tokens = (input: number, output: number) => ({
    input,
    output,
    reasoning: 0,
    cachedInput: 0,
  })
  const row = (overrides: Partial<UsageRow>): UsageRow => ({
    userId: 'ana',
    storeId: 's1',
    model: 'openai:gpt-6.2-sol',
    questions: 1,
    requests: 1,
    tokens: tokens(1_000_000, 0),
    cacheWrite: 0,
    ...overrides,
  })

  test('sums each person, most questions first, at each store prices', ({ assert }) => {
    const offered = new Map([
      [
        's2',
        [
          {
            id: 'openai:gpt-6.2-sol',
            provider: 'openai' as const,
            model: 'gpt-6.2-sol',
            pricing: { input: 10, cachedInput: 1, output: 10 },
          },
        ],
      ],
    ])
    const rows = [
      row({ userId: 'ana', questions: 2, requests: 3 }),
      row({ userId: 'ana', storeId: 's2', questions: 1, lastUsedAt: new Date('2026-12-01') }),
      row({ userId: 'bia', questions: 5 }),
      row({ userId: null, questions: 1 }),
    ]
    const people = totalsBy(rows, (usage) => usage.userId ?? null, offered)
    assert.deepEqual(
      people.map((person) => [person.key, person.questions]),
      [
        ['bia', 5],
        ['ana', 3],
        [null, 1],
      ]
    )
    const ana = people.find((person) => person.key === 'ana')!
    // 1M input at the list price (US$ 2) + 1M at the store's own (US$ 10).
    assert.closeTo(ana.cost!, 12, 0.0001)
    assert.equal(ana.requests, 4)
    assert.deepEqual(ana.storeIds, ['s1', 's2'])
    assert.equal(ana.lastUsedAt?.toISOString(), '2026-12-01T00:00:00.000Z')
  })

  test('a model without a price leaves the cost short, not wrong', ({ assert }) => {
    const total = grandTotal(
      [row({ model: 'acme:mystery' }), row({ model: 'openai:gpt-6.2-sol' })],
      new Map()
    )
    assert.isTrue(total.partial)
    assert.closeTo(total.cost!, 2, 0.0001)
    const none = grandTotal([row({ model: 'acme:mystery' })], new Map())
    assert.isNull(none.cost)
  })
})

test.group('Assistant insights periods', () => {
  test('whole business days: today so far and the days before, then as many before them', ({
    assert,
  }) => {
    const now = DateTime.fromISO('2026-12-05T15:00:00Z') as DateTime<true>
    const { current, previous } = periodsOf(7, now)
    // From the start of the first day in São Paulo (UTC-3).
    assert.equal(current.from.toUTC().toISO(), '2026-11-29T03:00:00.000Z')
    assert.equal(current.to.toISO(), now.toISO())
    assert.equal(previous.to.toISO(), current.from.toISO())
    assert.equal(previous.from.toUTC().toISO(), '2026-11-22T03:00:00.000Z')
    // The charts' days are exactly the period's.
    const days = businessDays(current.to, 7)
    assert.equal(days[0], current.from.toISODate())
    assert.equal(days.at(-1), '2026-12-05')
  })

  test('every business day of the period, the last one included', ({ assert }) => {
    // 01:00 UTC is still the day before in São Paulo.
    const days = businessDays(DateTime.fromISO('2026-12-05T01:00:00Z'), 3)
    assert.deepEqual(days, ['2026-12-02', '2026-12-03', '2026-12-04'])
  })

  test('a person deleted since shows as nobody', ({ assert }) => {
    assert.isNull(personRef(undefined))
  })
})
