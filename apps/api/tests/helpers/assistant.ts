import app from '@adonisjs/core/services/app'
import type Store from '#models/store'
import AssistantModels from '#assistant/models'
import { say, scriptedModel, type ModelCall, type StreamPart } from '#assistant/scripted_model'

type Chunk = Record<string, any>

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
