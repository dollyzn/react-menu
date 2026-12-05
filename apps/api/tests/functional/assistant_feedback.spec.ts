import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import app from '@adonisjs/core/services/app'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import StoreRole from '#enums/store_role'
import AssistantConversation from '#models/assistant_conversation'
import AssistantFeedback from '#models/assistant_feedback'
import AssistantUsage from '#models/assistant_usage'
import AssistantModels from '#assistant/models'
import { say } from '#assistant/scripted_model'
import { PROMPT_VERSION } from '#assistant/prompt'
import { pruneAssistantFeedback } from '#jobs/prune_assistant_feedback'
import { createMenuStore, createStore, createUser, linkUser } from '#tests/helpers/fixtures'
import { emptyDatabase } from '#tests/helpers/database'
import { chunks, testModel } from '#tests/helpers/assistant'

async function setup() {
  const menu = await createMenuStore()
  const manager = await createUser({ name: 'Gerente' })
  const attendant = await createUser({ name: 'Atendente' })
  const cook = await createUser()
  await linkUser(menu.store, manager, StoreRole.MANAGER)
  await linkUser(menu.store, attendant, StoreRole.ATTENDANT)
  await linkUser(menu.store, cook, StoreRole.KITCHEN)
  return { ...menu, manager, attendant, cook, ...testModel() }
}

/** One question answered by Pipo: the conversation and the answer's id. */
async function askPipo(
  client: ApiClient,
  storeId: string,
  user: Awaited<ReturnType<typeof createUser>>,
  text = 'Quanto vendi ontem?'
) {
  const id = randomUUID()
  const response = await client
    .post(`/api/v1/stores/${storeId}/assistant/chat`)
    .json({
      id,
      effort: 'deep',
      page: 'Relatórios',
      message: { id: randomUUID(), role: 'user', parts: [{ type: 'text', text }] },
    })
    .loginAs(user)
  const start = chunks(response.text()).find((chunk) => chunk.type === 'start')!
  return { conversationId: id, messageId: start.messageId as string }
}

const feedbackUrl = (storeId: string, conversationId: string, messageId: string) =>
  `/api/v1/stores/${storeId}/assistant/conversations/${conversationId}/messages/${messageId}/feedback`

test.group('Assistant feedback', (group) => {
  group.each.setup(() => emptyDatabase)
  group.each.teardown(() => app.container.restore(AssistantModels))

  test('a person rates an answer; the answer is kept with what answered it', async ({
    client,
    assert,
  }) => {
    const { store, attendant, turns } = await setup()
    turns.push(say.tool('orders_now', {}), say.text('Tudo tranquilo hoje.'))
    const { conversationId, messageId } = await askPipo(client, store.id, attendant)
    const url = feedbackUrl(store.id, conversationId, messageId)

    const down = await client
      .put(url)
      .json({ rating: 'down', reasons: ['wrong_number', 'wrong_number'], comment: ' faltou ' })
      .loginAs(attendant)
    down.assertStatus(200)
    assert.deepEqual(down.body().data, {
      rating: 'down',
      reasons: ['wrong_number'],
      comment: 'faltou',
    })

    const saved = await AssistantFeedback.findByOrFail('messageId', messageId)
    assert.equal(saved.storeId, store.id)
    assert.equal(saved.userId, attendant.id)
    assert.equal(saved.status, 'new')
    assert.isNull(saved.reviewNote)
    assert.isNull(saved.reviewedAt)
    assert.equal(saved.effort, 'deep')
    assert.equal(saved.page, 'Relatórios')
    assert.equal(saved.promptVersion, PROMPT_VERSION)
    assert.deepEqual(saved.tools, ['orders_now'])
    assert.equal(saved.snapshot!.question, 'Quanto vendi ontem?')
    assert.include(JSON.stringify(saved.snapshot!.answer), 'Tudo tranquilo hoje.')

    // The conversation's detail brings the person's rating.
    const detail = await client
      .get(`/api/v1/stores/${store.id}/assistant/conversations/${conversationId}`)
      .loginAs(attendant)
    assert.deepEqual(detail.body().data.feedback, {
      [messageId]: { rating: 'down', reasons: ['wrong_number'], comment: 'faltou' },
    })

    // Reviewed, then the person changes their mind: back to the review, from scratch.
    saved.merge({ status: 'resolved', reviewNote: 'Visto.', reviewedAt: DateTime.now() })
    await saved.save()
    await client
      .put(url)
      .json({ rating: 'up', reasons: ['slow'] })
      .loginAs(attendant)
    await saved.refresh()
    assert.equal(saved.rating, 'up')
    assert.deepEqual(saved.reasons, [])
    assert.equal(saved.status, 'new')

    // The same thumb saying something new (a reason, a comment) is looked at again too.
    await client
      .put(url)
      .json({ rating: 'down', reasons: ['slow'] })
      .loginAs(attendant)
    saved.merge({ status: 'resolved', reviewNote: 'Visto.', reviewedAt: DateTime.now() })
    await saved.save()
    await client
      .put(url)
      .json({ rating: 'down', reasons: ['slow'] })
      .loginAs(attendant)
    await saved.refresh()
    assert.equal(saved.status, 'resolved', 'the same rating again changes nothing')
    await client
      .put(url)
      .json({ rating: 'down', reasons: ['slow'], comment: 'ainda errado' })
      .loginAs(attendant)
    await saved.refresh()
    assert.equal(saved.status, 'new')
    assert.isNull(saved.reviewNote)
    assert.equal(
      await AssistantFeedback.query()
        .count('* as total')
        .first()
        .then((r) => Number(r!.$extras.total)),
      1
    )

    // Taken back, twice (a retried request): both succeed.
    const cleared = await client.delete(url).loginAs(attendant)
    cleared.assertStatus(200)
    const again = await client.delete(url).loginAs(attendant)
    again.assertStatus(200)
    assert.isNull(await AssistantFeedback.findBy('messageId', messageId))
  })

  test("nobody rates another person's or another store's answers, nor a question", async ({
    client,
    assert,
  }) => {
    const { store, manager, attendant, cook } = await setup()
    const { conversationId, messageId } = await askPipo(client, store.id, attendant)
    const url = feedbackUrl(store.id, conversationId, messageId)
    const body = { rating: 'up' }

    // Another person of the same store: the conversation doesn't exist for them.
    const other = await client.put(url).json(body).loginAs(manager)
    other.assertStatus(404)
    // The kitchen doesn't use Pipo.
    const kitchen = await client.put(url).json(body).loginAs(cook)
    kitchen.assertStatus(403)
    // Through another store the person also belongs to.
    const second = await createStore()
    await linkUser(second, attendant, StoreRole.MANAGER)
    const elsewhere = await client
      .put(feedbackUrl(second.id, conversationId, messageId))
      .json(body)
      .loginAs(attendant)
    elsewhere.assertStatus(404)
    // The person's own question isn't an answer.
    const conversation = await AssistantConversation.findOrFail(conversationId)
    const questionId = conversation.uiMessages[0].id
    const question = await client
      .put(feedbackUrl(store.id, conversationId, questionId))
      .json(body)
      .loginAs(attendant)
    question.assertStatus(422)
    // An answer that isn't there (still streaming, or generated again).
    const missing = await client
      .put(feedbackUrl(store.id, conversationId, 'nope'))
      .json(body)
      .loginAs(attendant)
    missing.assertStatus(404)
    assert.equal(
      await AssistantFeedback.query()
        .count('* as total')
        .first()
        .then((r) => Number(r!.$extras.total)),
      0
    )
  })

  test('deleting the conversation drops the answer, the rating stays', async ({
    client,
    assert,
  }) => {
    const { store, manager } = await setup()
    const { conversationId, messageId } = await askPipo(client, store.id, manager)
    await client
      .put(feedbackUrl(store.id, conversationId, messageId))
      .json({ rating: 'down', reasons: ['misunderstood'], comment: 'nada a ver' })
      .loginAs(manager)

    const deleted = await client
      .delete(`/api/v1/stores/${store.id}/assistant/conversations/${conversationId}`)
      .loginAs(manager)
    deleted.assertStatus(200)
    const kept = await AssistantFeedback.findByOrFail('messageId', messageId)
    assert.isNull(kept.snapshot)
    assert.isNull(kept.comment)
    assert.isNull(kept.conversationId)
    assert.equal(kept.rating, 'down')
    assert.deepEqual(kept.reasons, ['misunderstood'])

    // The account removed: its conversations go, and the answers kept with them.
    const second = await askPipo(client, store.id, manager, 'E hoje?')
    await client
      .put(feedbackUrl(store.id, second.conversationId, second.messageId))
      .json({ rating: 'down', comment: 'de novo' })
      .loginAs(manager)
    await manager.delete()
    const orphan = await AssistantFeedback.findByOrFail('messageId', second.messageId)
    assert.isNull(orphan.snapshot)
    assert.isNull(orphan.comment)
    assert.isNull(orphan.userId)
  })

  test('answers are kept for 180 days', async ({ client, assert }) => {
    const { store, manager } = await setup()
    const first = await askPipo(client, store.id, manager)
    const second = await askPipo(client, store.id, manager, 'E hoje?')
    for (const answer of [first, second]) {
      await client
        .put(feedbackUrl(store.id, answer.conversationId, answer.messageId))
        .json({ rating: 'up' })
        .loginAs(manager)
    }
    const old = await AssistantFeedback.findByOrFail('messageId', first.messageId)
    old.snapshotAt = DateTime.now().minus({ days: 181 })
    await old.save()

    assert.equal(await pruneAssistantFeedback(DateTime.now()), 1)
    await old.refresh()
    assert.isNull(old.snapshot)
    assert.equal(old.rating, 'up')
    const recent = await AssistantFeedback.findByOrFail('messageId', second.messageId)
    assert.isNotNull(recent.snapshot)
  })

  test('managers see the totals and who uses Pipo, never the answers', async ({
    client,
    assert,
  }) => {
    const { store, manager, attendant, cook } = await setup()
    const a = await askPipo(client, store.id, attendant)
    const b = await askPipo(client, store.id, attendant, 'E hoje?')
    await askPipo(client, store.id, manager)
    await client
      .put(feedbackUrl(store.id, a.conversationId, a.messageId))
      .json({ rating: 'down', reasons: ['slow'], comment: 'segredo do atendente' })
      .loginAs(attendant)
    await client
      .put(feedbackUrl(store.id, b.conversationId, b.messageId))
      .json({ rating: 'up' })
      .loginAs(attendant)
    // Another store's usage and ratings don't count here.
    const other = await createMenuStore()
    await linkUser(other.store, manager, StoreRole.MANAGER)
    await AssistantUsage.create({
      storeId: other.store.id,
      userId: manager.id,
      model: 'x:y',
      question: true,
    })

    const url = `/api/v1/stores/${store.id}/assistant-insights`
    const attendantView = await client.get(url).loginAs(attendant)
    attendantView.assertStatus(403)
    const cookView = await client.get(url).loginAs(cook)
    cookView.assertStatus(403)

    const response = await client.get(url).qs({ days: 7 }).loginAs(manager)
    response.assertStatus(200)
    const data = response.body().data
    assert.equal(data.days, 7)
    assert.deepEqual(data.current, { up: 1, down: 1 })
    assert.deepEqual(data.previous, { up: 0, down: 0 })
    assert.equal(data.answers, 3)
    assert.deepEqual(data.reasons, [{ reason: 'slow', count: 1 }])
    assert.deepEqual(
      data.people.map((person: any) => [person.user.name, person.questions]),
      [
        ['Atendente', 2],
        ['Gerente', 1],
      ]
    )
    assert.notInclude(JSON.stringify(data), 'segredo')
    assert.notInclude(JSON.stringify(data), 'Quanto vendi')

    const invalid = await client.get(url).qs({ days: 12 }).loginAs(manager)
    invalid.assertStatus(422)
  })

  test('super users review every rating and see usage across stores', async ({
    client,
    assert,
  }) => {
    const { store, manager } = await setup()
    const admin = await createUser({ name: 'Admin', superUser: true })
    const answer = await askPipo(client, store.id, manager)
    await client
      .put(feedbackUrl(store.id, answer.conversationId, answer.messageId))
      .json({ rating: 'down', reasons: ['wrong_number'], comment: 'o total está errado' })
      .loginAs(manager)
    const other = await createMenuStore()
    const otherManager = await createUser({ name: 'Outra' })
    await linkUser(other.store, otherManager, StoreRole.MANAGER)
    const otherAnswer = await askPipo(client, other.store.id, otherManager, 'Abre a loja')
    await client
      .put(feedbackUrl(other.store.id, otherAnswer.conversationId, otherAnswer.messageId))
      .json({ rating: 'up' })
      .loginAs(otherManager)

    // Store managers aren't super users.
    for (const path of ['/overview', '/usage', '/feedback']) {
      const refused = await client.get(`/api/v1/admin/assistant${path}`).loginAs(manager)
      refused.assertStatus(403)
    }

    const overview = await client.get('/api/v1/admin/assistant/overview').loginAs(admin)
    overview.assertStatus(200)
    const stats = overview.body().data
    assert.deepEqual(stats.current, { up: 1, down: 1 })
    assert.equal(stats.pending, 1)
    assert.equal(stats.answers, 2)
    assert.lengthOf(stats.daily, 30)
    // Today: both ratings.
    assert.deepInclude(stats.daily.at(-1), { up: 1, down: 1 })
    assert.deepEqual(stats.byPromptVersion, [{ key: PROMPT_VERSION, up: 1, down: 1 }])
    assert.equal(stats.promptVersion, PROMPT_VERSION)

    const list = await client
      .get('/api/v1/admin/assistant/feedback')
      .qs({ rating: ['down'], page: 1, facets: true })
      .loginAs(admin)
    list.assertStatus(200)
    assert.lengthOf(list.body().data, 1)
    const row = list.body().data[0]
    assert.equal(row.store.id, store.id)
    assert.equal(row.user.name, 'Gerente')
    assert.equal(row.question, 'Quanto vendi ontem?')
    assert.deepEqual(list.body().meta.facets.rating, { down: 1, up: 1 })
    const search = await client
      .get('/api/v1/admin/assistant/feedback')
      .qs({ search: 'total está', page: 1 })
      .loginAs(admin)
    assert.lengthOf(search.body().data, 1)
    // % and _ are letters in the search, not wildcards.
    const wildcard = await client
      .get('/api/v1/admin/assistant/feedback')
      .qs({ search: '%', page: 1 })
      .loginAs(admin)
    assert.lengthOf(wildcard.body().data, 0)
    // Oldest or newest first (anything else is ignored), and one store's only.
    const ids = async (qs: Record<string, unknown>) => {
      const page = await client.get('/api/v1/admin/assistant/feedback').qs(qs).loginAs(admin)
      page.assertStatus(200)
      return page.body().data.map((entry: any) => entry.id)
    }
    const newest = await ids({ page: 1 })
    assert.lengthOf(newest, 2)
    assert.deepEqual(await ids({ page: 1, sort: 'createdAt:asc' }), [...newest].reverse())
    assert.deepEqual(await ids({ page: 1, sort: 'question:asc' }), newest)
    const otherStore = await ids({ page: 1, storeId: other.store.id })
    assert.deepEqual(otherStore, [newest[0]])

    const detail = await client.get(`/api/v1/admin/assistant/feedback/${row.id}`).loginAs(admin)
    assert.include(JSON.stringify(detail.body().data.snapshot.answer), 'Pronto.')
    assert.isString(detail.body().data.snapshotExpiresAt)

    const reviewed = await client
      .patch(`/api/v1/admin/assistant/feedback/${row.id}`)
      .json({ status: 'resolved', reviewNote: 'Ajustado no prompt.' })
      .loginAs(admin)
    reviewed.assertStatus(200)
    assert.equal(reviewed.body().data.status, 'resolved')
    assert.deepEqual(reviewed.body().data.reviewedBy, { id: admin.id, name: 'Admin' })
    const refusedReview = await client
      .patch(`/api/v1/admin/assistant/feedback/${row.id}`)
      .json({ status: 'resolved' })
      .loginAs(manager)
    refusedReview.assertStatus(403)

    const usage = await client.get('/api/v1/admin/assistant/usage').loginAs(admin)
    usage.assertStatus(200)
    assert.equal(usage.body().data.total.questions, 2)
    assert.sameMembers(
      usage.body().data.stores.map((entry: any) => entry.store.id),
      [store.id, other.store.id]
    )
    assert.sameMembers(
      usage.body().data.people.map((person: any) => person.user.name),
      ['Gerente', 'Outra']
    )

    const removed = await client.delete(`/api/v1/admin/assistant/feedback/${row.id}`).loginAs(admin)
    removed.assertStatus(200)
    assert.isNull(await AssistantFeedback.find(row.id))
    // Deleting it again (a lost answer) is no error.
    const again = await client.delete(`/api/v1/admin/assistant/feedback/${row.id}`).loginAs(admin)
    again.assertStatus(200)
  })
})
