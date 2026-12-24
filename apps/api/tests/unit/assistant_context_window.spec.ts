import { test } from '@japa/runner'
import type { UIMessage } from 'ai'
import {
  BLOCK,
  contextWindow,
  droppedNote,
  KEEP_TURNS,
  OMITTED_OUTPUT,
  OMITTED_PHOTO,
} from '#assistant/context_window'
import { forModel } from '#assistant/messages'

const ask = (n: number, extra: object[] = []): UIMessage => ({
  id: `q${n}`,
  role: 'user',
  parts: [{ type: 'text', text: `Pergunta ${n}` }, ...(extra as UIMessage['parts'])],
})

/** A reply with a thought, a tool's result (`size` characters) and its text. */
const reply = (n: number, size = 100, said = ''): UIMessage =>
  ({
    id: `r${n}`,
    role: 'assistant',
    parts: [
      { type: 'step-start' },
      { type: 'reasoning', text: 'pensando', providerMetadata: { openai: { itemId: 'rs_1' } } },
      {
        type: 'tool-sales_summary',
        toolCallId: `call-${n}`,
        state: 'output-available',
        input: { days: 7 },
        output: { rows: 'x'.repeat(size) },
        callProviderMetadata: { openai: { itemId: 'fc_1' } },
      },
      { type: 'data-approval', id: `call-${n}`, data: {} },
      { type: 'text', text: `Resposta ${n}${said}` },
    ],
  }) as UIMessage

const conversation = (turns: number, size = 100, said = '') =>
  Array.from({ length: turns }, (_, i) => [ask(i + 1), reply(i + 1, size, said)]).flat()

const ids = (messages: UIMessage[]) => messages.map((message) => message.id)
const tool = (message: UIMessage) =>
  (message.parts as any[]).find((part) => part.type === 'tool-sales_summary')

test.group('Assistant context window', () => {
  test('a short conversation goes whole', ({ assert }) => {
    const messages = conversation(KEEP_TURNS + BLOCK - 1)
    assert.deepEqual(contextWindow(messages), messages)
  })

  test('old turns go light, whole blocks at a time; the recent ones as they are', ({ assert }) => {
    const messages = conversation(KEEP_TURNS + BLOCK + 1)
    const read = contextWindow(messages)
    assert.deepEqual(ids(read), ids(messages))

    // The first block is light: the text stays, the result and the rest go.
    const old = read[1]
    assert.equal(tool(old).output, OMITTED_OUTPUT)
    assert.notProperty(tool(old), 'callProviderMetadata')
    assert.deepEqual(
      (old.parts as any[]).map((part) => part.type),
      ['step-start', 'tool-sales_summary', 'text']
    )
    assert.equal((old.parts as any[]).at(-1).text, 'Resposta 1')

    // The turn after the block goes whole, even past KEEP_TURNS from the end.
    assert.deepEqual(read[BLOCK * 2 + 1], messages[BLOCK * 2 + 1])
    assert.deepEqual(read.at(-1), messages.at(-1))
    // The saved conversation is untouched.
    assert.deepEqual(tool(messages[1]).output, { rows: 'x'.repeat(100) })
  })

  test('between two block moves, what the model reads first stays the same', ({ assert }) => {
    const before = contextWindow(conversation(KEEP_TURNS + BLOCK))
    const after = contextWindow(conversation(KEEP_TURNS + BLOCK + BLOCK - 1))
    assert.deepEqual(after.slice(0, before.length - 2), before.slice(0, -2))
  })

  test("an old turn's photos become a line", ({ assert }) => {
    const photo = { type: 'file', mediaType: 'image/png', url: 'data:image/png;base64,AAAA' }
    const messages = [ask(1, [photo]), reply(1), ...conversation(KEEP_TURNS + BLOCK).slice(2)]
    const [first] = contextWindow(messages)
    assert.deepEqual(first.parts as any[], [
      { type: 'text', text: 'Pergunta 1' },
      { type: 'text', text: OMITTED_PHOTO },
    ])
  })

  test('past the budget, the oldest blocks are left out with a note; the recent turns stay', ({
    assert,
  }) => {
    // Long answers, ~2,000 tokens a turn even when light: 18 turns pass 30,000.
    const turns = KEEP_TURNS + BLOCK * 3
    const messages = conversation(turns, 100, 'y'.repeat(8000))
    const read = contextWindow(messages)
    const first = read[0]
    assert.equal(first.role, 'user')
    const dropped = Number(first.id.slice(1)) - 1
    assert.equal(dropped, BLOCK)
    assert.equal((first.parts[0] as any).text, droppedNote(dropped))
    // Every recent turn is still there, whole.
    assert.deepEqual(read.slice(-KEEP_TURNS * 2), messages.slice(-KEEP_TURNS * 2))
  })

  test('forModel reads the window, with the context block of each question', ({ assert }) => {
    const messages = conversation(KEEP_TURNS + BLOCK).map((message) =>
      message.role === 'user' ? { ...message, metadata: { context: '<contexto/>' } } : message
    )
    const read = forModel(messages)
    assert.equal((read[0].parts[0] as any).text, '<contexto/>')
    assert.equal(tool(read[1]).output, OMITTED_OUTPUT)
  })
})
