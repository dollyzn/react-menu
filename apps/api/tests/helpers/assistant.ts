import { randomUUID } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import StoreRole from '#enums/store_role'
import Order from '#models/order'
import type Store from '#models/store'
import type User from '#models/user'
import OrderService from '#services/order_service'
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

/** The card, the refusal and the result of a chat's only tool call. */
export const previewOf = (stream: Chunk[]) =>
  stream.find((chunk) => chunk.type === 'data-approval')?.data
export const errorOf = (stream: Chunk[]) =>
  stream.find((chunk) => chunk.type === 'tool-output-error')?.errorText as string | undefined
export const outputOf = (stream: Chunk[]) =>
  stream.find((chunk) => chunk.type === 'tool-output-available')?.output

/** The assistant at the counter: orders sold and made, a tool called and its card approved. */
export async function counterChat(client: any) {
  const menu = await setupAssistant()
  const chat = (body: object, who: User) =>
    streamOf(client.post(`/api/v1/stores/${menu.store.id}/assistant/chat`).json(body).loginAs(who))
  /** One tool call: its stream, and the answer to its card. */
  const call = async (tool: StreamPart[], who: User) => {
    menu.turns.push(tool)
    const body = ask('Pedido')
    const stream = await chat(body, who)
    return { stream, approve: () => chat(answer(body.id, stream, true), who) }
  }
  /** An order from the POS: two "Pastel de Carne" and a Coca-Cola (R$ 36), unpaid by default. */
  const sell = async (extra: object = {}) => {
    const response = await client
      .post(`/api/v1/stores/${menu.store.id}/orders`)
      .json({
        customer: { name: 'Ana' },
        lines: [
          { itemId: menu.carne.id, quantity: 2, notes: 'bem passado' },
          { itemId: menu.coca.id, quantity: 1 },
        ],
        ...extra,
      })
      .loginAs(menu.manager)
    response.assertStatus(200)
    return await Order.findOrFail(response.body().data.id)
  }
  const make = async (order: Order) => {
    const lines = await order.related('items').query().where('requiresPreparation', true)
    const orders = await app.container.make(OrderService)
    await orders.prepareUnits(
      menu.store.id,
      lines.map((line) => ({ lineId: line.id, quantity: line.quantity })),
      menu.cook
    )
    await order.refresh()
  }
  return { ...menu, call, sell, make }
}
