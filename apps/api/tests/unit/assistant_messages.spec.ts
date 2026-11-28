import { test } from '@japa/runner'
import type { UIMessage, UIMessageChunk } from 'ai'
import {
  DENIED_REASON,
  forModel,
  reasoningTimer,
  SKIPPED_REASON,
  takeIncoming,
} from '#assistant/messages'

const question = (id: string, text: string) => ({
  id,
  role: 'user' as const,
  parts: [{ type: 'text', text }],
})

/** A reply whose write waits for approval `approvalId`. */
const waiting = (id: string, approvalId: string, extra: Record<string, unknown> = {}): UIMessage =>
  ({
    id,
    role: 'assistant',
    parts: [
      {
        type: 'tool-update_items',
        toolCallId: `call-${approvalId}`,
        state: 'approval-requested',
        input: {},
        approval: { id: approvalId },
        ...extra,
      },
    ],
  }) as UIMessage

const approvalOf = (message: UIMessage) => (message.parts[0] as any).approval

test.group('Assistant messages', () => {
  test('a question goes in with its context, and names the conversation', ({ assert }) => {
    const messages: UIMessage[] = []
    const taken = takeIncoming(messages, question('q1', '  Quanto  vendi\nhoje? '), '<contexto/>')
    assert.deepEqual(taken, { skipModel: false, title: 'Quanto vendi hoje?' })
    assert.lengthOf(messages, 1)
    assert.deepEqual((messages[0].metadata as any).context, '<contexto/>')

    // The model reads the context block first.
    const [read] = forModel(messages)
    assert.deepEqual(
      read.parts.map((part: any) => part.text),
      ['<contexto/>', 'Quanto  vendi\nhoje?']
    )
  })

  test('a new question declines the writes left unanswered', ({ assert }) => {
    const messages = [waiting('r1', 'a1')]
    takeIncoming(messages, question('q2', 'Deixa pra lá'), '')
    assert.equal((messages[0].parts[0] as any).state, 'output-denied')
    assert.deepEqual(approvalOf(messages[0]), { id: 'a1', approved: false, reason: SKIPPED_REASON })
  })

  test('asking again replaces the question and what came after it', ({ assert }) => {
    const messages: UIMessage[] = []
    takeIncoming(messages, question('q1', 'Primeira'), '')
    messages.push({ id: 'r1', role: 'assistant', parts: [{ type: 'text', text: 'Resposta' }] })
    takeIncoming(messages, question('q1', 'Primeira, editada'), '')
    assert.deepEqual(
      messages.map((message) => message.id),
      ['q1']
    )
    assert.equal((messages[0].parts[0] as any).text, 'Primeira, editada')
  })

  test('asking again is refused once that answer changed data', ({ assert }) => {
    const messages: UIMessage[] = []
    takeIncoming(messages, question('q1', 'Muda o preço'), '')
    const applied = waiting('r1', 'a1', {
      state: 'output-available',
      approval: { id: 'a1', approved: true },
    })
    messages.push(applied)
    assert.throws(
      () => takeIncoming(messages, question('q1', 'Muda o preço'), ''),
      'Essa resposta já mudou dados da loja. Mande uma nova mensagem em vez de gerar de novo.'
    )
  })

  test('an approval answers only the last reply, once', ({ assert }) => {
    const messages = [waiting('r0', 'old'), waiting('r1', 'a1')]
    const answer = (id: string, approved: boolean) => ({
      id,
      role: 'assistant' as const,
      parts: [{ type: 'tool-update_items', approval: { id: 'a1', approved } }],
    })

    // Another message's id: nothing answered, nothing runs.
    assert.isTrue(takeIncoming(messages, answer('r0', true), '').skipModel)

    const refused = takeIncoming(messages, answer('r1', false), '')
    assert.deepEqual(refused, { skipModel: false, title: null })
    assert.deepEqual(approvalOf(messages[1]), { id: 'a1', approved: false, reason: DENIED_REASON })
    // The older reply's write still waits.
    assert.deepEqual(approvalOf(messages[0]), { id: 'old' })

    // The same answer again: already answered, so the model isn't called.
    assert.isTrue(takeIncoming(messages, answer('r1', false), '').skipModel)
  })

  test('a question never replaces a reply that shares its id', ({ assert }) => {
    const messages: UIMessage[] = [
      { id: 'q1', role: 'user', parts: [{ type: 'text', text: 'Oi' }] },
      { id: 'r1', role: 'assistant', parts: [{ type: 'text', text: 'Olá' }] },
    ]
    takeIncoming(messages, question('r1', 'E agora?'), '')
    assert.deepEqual(
      messages.map((message) => `${message.role}:${message.id}`),
      ['user:q1', 'assistant:r1', 'user:r1']
    )
  })

  test('writes an approval left out are declined, not left waiting', ({ assert }) => {
    const reply = waiting('r1', 'a1')
    reply.parts.push({ ...waiting('r1', 'a2').parts[0], type: 'tool-record_stock' } as any)
    const messages = [reply]
    const taken = takeIncoming(
      messages,
      {
        id: 'r1',
        role: 'assistant',
        parts: [{ type: 'tool-update_items', approval: { id: 'a1', approved: true } }],
      },
      ''
    )
    assert.isFalse(taken.skipModel)
    assert.deepEqual(
      messages[0].parts.map((part: any) => [part.state, part.approval.approved]),
      [
        ['approval-responded', true],
        ['output-denied', false],
      ]
    )
  })

  test('a reply cut off goes to the model without its reasoning or provider ids', ({ assert }) => {
    const cut = {
      id: 'r1',
      role: 'assistant',
      parts: [
        { type: 'reasoning', text: 'pensando', state: 'streaming' },
        { type: 'text', text: 'Vendeu', state: 'streaming', providerMetadata: { openai: {} } },
      ],
    } as UIMessage
    const failed = { id: 'r2', role: 'assistant', parts: [{ type: 'step-start' }] } as UIMessage
    const read = forModel([cut, failed])
    assert.lengthOf(read, 1)
    assert.deepEqual(read[0].parts, [{ type: 'text', text: 'Vendeu', state: 'streaming' }] as any)
  })

  test('each thought is timed, continuing the list the reply already had', async ({ assert }) => {
    // Read when each thought starts and ends.
    const times = [1000, 1250]
    const chunks: UIMessageChunk[] = [
      { type: 'reasoning-start', id: 't1' },
      { type: 'reasoning-end', id: 't1' },
      { type: 'text-start', id: 'x' },
    ]
    const timed = new ReadableStream<UIMessageChunk>({
      pull(controller) {
        const next = chunks.shift()
        if (!next) return controller.close()
        controller.enqueue(next)
      },
    }).pipeThrough(reasoningTimer([40], () => times.shift()!))
    // Stored metadata may hold null: the list starts empty.
    assert.doesNotThrow(() => reasoningTimer(null))

    const out: UIMessageChunk[] = []
    for await (const chunk of timed as unknown as AsyncIterable<UIMessageChunk>) out.push(chunk)
    assert.deepEqual(
      out.map((chunk) => chunk.type),
      ['reasoning-start', 'reasoning-end', 'message-metadata', 'text-start']
    )
    assert.deepEqual((out[2] as any).messageMetadata, { reasoningMs: [40, 250] })
  })
})
