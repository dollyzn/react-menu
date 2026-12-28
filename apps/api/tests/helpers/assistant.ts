import { randomUUID } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import StoreRole from '#enums/store_role'
import type Store from '#models/store'
import AssistantModels from '#assistant/models'
import { say, scriptedModel, type ModelCall, type StreamPart } from '#assistant/scripted_model'
import { createMenuStore, createUser, linkUser } from '#tests/helpers/fixtures'

export type Chunk = Record<string, any>

export const TEST_CHOICE = {
  id: 'anthropic:test-model',
  provider: 'anthropic' as const,
  model: 'test-model',
  name: 'Test',
  contextWindow: 100_000,
}

/** Answers with the scripted turns, in order (then "Pronto."). */
export function testModel() {
  const turns: StreamPart[][] = []
  const model = scriptedModel(() => turns.shift() ?? say.text('Pronto.'))
  class TestModels extends AssistantModels {
    enabled() {
      return true
    }
    choices() {
      return { models: [TEST_CHOICE], defaultModel: TEST_CHOICE.id }
    }
    resolve(_store: Store, requested?: string | null) {
      return !requested || requested === TEST_CHOICE.id ? { choice: TEST_CHOICE, model } : null
    }
  }
  app.container.swap(AssistantModels, () => new TestModels())
  return { turns, calls: model.doStreamCalls as ModelCall[] }
}

/** The UI chunks of an SSE answer. */
export function chunks(body: string): Chunk[] {
  return body
    .split('\n')
    .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map((line) => JSON.parse(line.slice(6)))
}

/** The chunks of a chat request's answer. */
export async function streamOf(request: PromiseLike<{ text(): string }>) {
  const response = await request
  return chunks(response.text())
}

/** The outputs of a stream by tool name: the tools of one step finish in any order. */
export function outputsByTool(stream: Chunk[]) {
  const nameOf = (id: string) =>
    stream.find((c) => c.type === 'tool-input-available' && c.toolCallId === id)!.toolName
  return new Map<string, any>(
    stream
      .filter((chunk) => chunk.type === 'tool-output-available')
      .map((chunk) => [nameOf(chunk.toolCallId), chunk.output])
  )
}

/** A store with a menu, a manager, an attendant and a cook, answered by a scripted model. */
export async function setupAssistant() {
  const menu = await createMenuStore()
  const manager = await createUser()
  const attendant = await createUser()
  const cook = await createUser()
  await linkUser(menu.store, manager, StoreRole.MANAGER)
  await linkUser(menu.store, attendant, StoreRole.ATTENDANT)
  await linkUser(menu.store, cook, StoreRole.KITCHEN)
  return { ...menu, manager, attendant, cook, ...testModel() }
}

/** A question to the assistant, in a new conversation or in `id`. */
export const ask = (text: string, id: string = randomUUID()) => ({
  id,
  message: { id: randomUUID(), role: 'user', parts: [{ type: 'text', text }] },
})

/** The assistant's message answering its waiting writes. */
export function answer(id: string, first: Chunk[], approved: boolean) {
  return {
    id,
    message: {
      id: first.find((chunk) => chunk.type === 'start')!.messageId,
      role: 'assistant',
      parts: first
        .filter((chunk) => chunk.type === 'tool-approval-request')
        .map((request) => ({
          type: 'tool-x',
          toolCallId: request.toolCallId,
          state: 'approval-responded',
          approval: { id: request.approvalId, approved },
        })),
    },
  }
}
