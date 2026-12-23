import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import { NO_ANSWER } from '#whatsapp/errors'
import app from '@adonisjs/core/services/app'
import WhatsAppMessageService from '#services/whatsapp_message_service'
import WhatsAppNoticeService from '#services/whatsapp_notice_service'
import StoreRole from '#enums/store_role'
import SendWhatsAppMessage from '#jobs/send_whatsapp_message'
import Order from '#models/order'
import OrderItem from '#models/order_item'
import WhatsAppConversation from '#models/whatsapp_conversation'
import WhatsAppInboundMessage from '#models/whatsapp_inbound_message'
import WhatsAppMessage, { MessageKind, MessageStatus } from '#models/whatsapp_message'
import WhatsAppMessageRepository from '#repositories/whatsapp_message_repository'
import { WhatsAppApiError } from '#whatsapp/client'
import { FOLLOW_TEXT } from '#whatsapp/notices'
import { createMenuStore, createStaff, linkUser } from '#tests/helpers/fixtures'
import { emptyDatabase } from '#tests/helpers/database'
import { failJob, fakeQueue, runJob } from '#tests/helpers/queue'
import { connectStore, useFakeGraph, VERIFY_TOKEN, webhookBody } from '#tests/helpers/fake_whatsapp'

const customer = { name: 'Ana Souza', phone: '(11) 98765-4321' }
const PHONE = '5511987654321'

/**
 * Order notices by WhatsApp (ADR 0025): only to customers who ask for them
 * ("Quero acompanhar meu pedido", from the tracking page's button), found by
 * the number their message came from, as free text inside the window it
 * opened. No templates.
 */
test.group('WhatsApp order notices', (group) => {
  group.each.setup(() => emptyDatabase)
  const meta = useFakeGraph(group)

  async function setup() {
    const { store, carne, coca } = await createMenuStore()
    const account = await connectStore(store)
    const cook = await createStaff()
    await linkUser(store, cook, StoreRole.KITCHEN)
    const cashier = await createStaff()
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    const manager = await createStaff()
    await linkUser(store, manager, StoreRole.MANAGER)
    return { store, carne, coca, account, cook, cashier, manager }
  }

  async function sendQueued() {
    const queued = await WhatsAppMessage.query().where('status', 'queued')
    for (const message of queued) await runJob(SendWhatsAppMessage, { messageId: message.id })
  }

  type Sent = {
    type: string
    text?: { body: string }
    interactive?: { type: string; body: { text: string }; action: { parameters: { url: string } } }
  }
  const sent = (index: number) => meta.graph.sent.at(index)!.body as Sent

  let wamid = 0
  /** A text from the customer's phone, through the webhook. */
  async function say(
    client: ApiClient,
    account: { phoneNumberId: string },
    body: string,
    { from = PHONE, secondsAgo = 0, id = `wamid.IN${++wamid}` } = {}
  ) {
    const { payload, signature } = webhookBody(account.phoneNumberId, {
      contacts: [{ wa_id: from, profile: { name: 'Ana' } }],
      messages: [
        {
          from,
          id,
          timestamp: String(Math.floor(Date.now() / 1000) - secondsAgo),
          type: 'text',
          text: { body },
        },
      ],
    })
    const response = await client
      .post('/api/v1/webhooks/whatsapp')
      .header('x-hub-signature-256', signature)
      .json(payload)
    response.assertStatus(200)
  }

  async function place(
    client: ApiClient,
    store: { slug: string },
    lines: { itemId: string; quantity: number }[],
    phone = customer.phone
  ) {
    const placed = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer: { ...customer, phone },
      paymentMethod: 'counter',
      lines,
    })
    placed.assertStatus(200)
    return await Order.findByOrFail('publicToken', placed.body().data.publicToken)
  }

  test('nothing until the customer asks; their message follows the order, answered with it laid out, then every step once, as free text', async ({
    client,
    assert,
  }) => {
    fakeQueue()
    const { store, carne, coca, cook, cashier, manager, account } = await setup()
    const order = await place(client, store, [
      { itemId: carne.id, quantity: 2 },
      { itemId: coca.id, quantity: 1 },
    ])
    await sendQueued()
    assert.lengthOf(meta.graph.sent, 0)

    // The tracking page offers the store's chat with the message written.
    const page = async () => {
      const response = await client.get(`/api/v1/public/orders/${order.publicToken}`)
      return response.body().data.whatsapp
    }
    assert.deepEqual(await page(), {
      link: `https://wa.me/${account.waNumber}?text=Quero%20acompanhar%20meu%20pedido`,
      following: false,
    })

    // Their message: the order laid out, at once.
    await say(client, account, FOLLOW_TEXT)
    assert.lengthOf(meta.graph.sent, 1)
    assert.equal(meta.graph.sent[0].to, PHONE)
    assert.equal(sent(0).type, 'text')
    assert.include(
      sent(0).text!.body,
      '• 2x Pastel de Carne\n• 1x Coca-Cola\n\n💰 *Total: R$ 36,00*'
    )
    const followed = await page()
    assert.isTrue(followed.following)

    // The kitchen makes one of the two pastries: "em preparo", with the link.
    const line = await OrderItem.query()
      .where({ orderId: order.id, itemId: carne.id })
      .firstOrFail()
    const prepare = () =>
      client
        .post(`/api/v1/stores/${store.id}/kitchen/prepare`)
        .json({ units: [{ lineId: line.id, quantity: 1 }] })
        .loginAs(cook)
    const started = await prepare()
    started.assertStatus(200)
    await sendQueued()
    assert.equal(sent(1).interactive!.type, 'cta_url')
    assert.include(sent(1).interactive!.body.text, 'Já estamos preparando')
    assert.include(sent(1).interactive!.action.parameters.url, `/pedido/${order.publicToken}`)

    // The store turns "retirado" off; only what differs from the defaults is kept.
    const toggled = await client
      .put(`/api/v1/stores/${store.id}/whatsapp/settings`)
      .json({ notices: { completed: false } })
      .loginAs(manager)
    toggled.assertStatus(200)
    const notices = toggled.body().data.account.notices as { kind: string; enabled: boolean }[]
    assert.deepEqual(Object.fromEntries(notices.map((notice) => [notice.kind, notice.enabled])), {
      preparing: true,
      ready: true,
      completed: false,
      cancelled: true,
    })
    await account.refresh()
    assert.deepEqual(account.notices, { completed: false })

    // The second one: "pronto".
    const done = await prepare()
    done.assertStatus(200)
    await sendQueued()
    assert.include(sent(2).text!.body, 'pronto para retirar')

    // Paid and handed over: "retirado" is off, nothing goes.
    const paid = await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/payment`)
      .json({ method: 'cash' })
      .loginAs(cashier)
    paid.assertStatus(200)
    const delivered = await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/complete`)
      .loginAs(cashier)
    delivered.assertStatus(200)
    await sendQueued()
    assert.lengthOf(meta.graph.sent, 3)
    assert.isNull(await page())

    // Nothing is sent twice, whatever runs again; nothing reached the attendant.
    const rows = await WhatsAppMessage.query().where('orderId', order.id)
    assert.sameMembers(
      rows.map((row) => row.kind),
      ['order_follow', 'order_preparing', 'order_ready']
    )
    for (const row of rows) await runJob(SendWhatsAppMessage, { messageId: row.id })
    assert.lengthOf(meta.graph.sent, 3)
    assert.lengthOf(await WhatsAppMessage.query().whereNotNull('conversationId'), 0)
  })

  test('a long message id is answered; the same message again (Meta delivering it again) answers nothing, even after the order was handed over', async ({
    client,
    assert,
  }) => {
    fakeQueue()
    const { store, carne, cashier, account } = await setup()
    const order = await place(client, store, [{ itemId: carne.id, quantity: 1 }])
    // Meta's ids have no fixed length: this key passes the old 120 characters.
    const id = `wamid.${'HBgNNTUxOTk5Nzc5Nzk4OBUCABIYIDNFQjBGRkM2RDdBNTRGQkMyMzA0NUUxQTU1QTQ4MzNCAA'.repeat(2)}==`
    await say(client, account, FOLLOW_TEXT, { id })
    assert.lengthOf(meta.graph.sent, 1)
    assert.include(sent(0).text!.body, '💰 *Total:')
    await order.refresh()
    assert.isNotNull(order.whatsappFollowedAt)

    // Handed over, then the same message arrives again: no "no order found".
    await client
      .post(`/api/v1/stores/${store.id}/orders/${order.id}/payment`)
      .json({ method: 'cash' })
      .loginAs(cashier)
    await client.post(`/api/v1/stores/${store.id}/orders/${order.id}/complete`).loginAs(cashier)
    await sendQueued()
    const before = meta.graph.sent.length
    await say(client, account, FOLLOW_TEXT, { id })
    await sendQueued()
    assert.lengthOf(meta.graph.sent, before)
    assert.lengthOf(await WhatsAppMessage.query().where('kind', MessageKind.ORDER_FOLLOW), 1)
  })

  test('a delivery that stopped halfway is finished when Meta delivers the message again: the answered order is followed, one not answered yet is answered, nothing twice', async ({
    client,
    assert,
  }) => {
    fakeQueue()
    const { store, carne, coca, account } = await setup()
    const first = await place(client, store, [{ itemId: carne.id, quantity: 1 }])
    await say(client, account, FOLLOW_TEXT, { id: 'wamid.AGAIN' })
    assert.lengthOf(meta.graph.sent, 1)
    // As if the first delivery had stopped right after answering this order,
    // before following it and before reaching a second one.
    await Order.query()
      .where('id', first.id)
      .update({ whatsappFollowedAt: null, whatsappWaId: null })
    const second = await place(client, store, [{ itemId: coca.id, quantity: 1 }])

    await say(client, account, FOLLOW_TEXT, { id: 'wamid.AGAIN' })
    assert.lengthOf(meta.graph.sent, 2, 'only the order not answered yet')
    assert.include(sent(1).text!.body, 'Coca-Cola')
    for (const order of [first, second]) {
      await order.refresh()
      assert.isNotNull(order.whatsappFollowedAt)
      assert.equal(order.whatsappWaId, PHONE)
    }

    // A third time: everything was answered.
    await say(client, account, FOLLOW_TEXT, { id: 'wamid.AGAIN' })
    assert.lengthOf(meta.graph.sent, 2)
  })

  test('while one delivery of a message answers it, another delivery of it sends nothing', async ({
    client,
    assert,
  }) => {
    fakeQueue()
    const { store, carne, account } = await setup()
    await place(client, store, [{ itemId: carne.id, quantity: 1 }])
    const notices = await app.container.make(WhatsAppNoticeService)
    const message = {
      from: PHONE,
      id: 'wamid.TWICE',
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: 'text' as const,
      text: { body: FOLLOW_TEXT },
    }
    const results = await Promise.all([
      notices.follow(account, message),
      notices.follow(account, message),
    ])
    assert.deepEqual(results, [true, true])
    assert.lengthOf(meta.graph.sent, 1)
  })

  test("found by the number only: another number is told none is in progress; a long message is the attendant's; a store without notices leaves it too", async ({
    client,
    assert,
  }) => {
    fakeQueue()
    const { store, carne, account } = await setup()
    const order = await place(client, store, [{ itemId: carne.id, quantity: 1 }])

    await say(client, account, 'quero acompanhar o pedido', { from: '5511900001111' })
    assert.lengthOf(meta.graph.sent, 1)
    assert.include(sent(0).text!.body, 'Não encontrei nenhum pedido em andamento')
    assert.equal(meta.graph.sent[0].to, '5511900001111')
    await order.refresh()
    assert.isNull(order.whatsappFollowedAt)

    // A conversation that mentions it isn't the button's message.
    await say(
      client,
      account,
      'quero acompanhar meu pedido mas antes queria saber se vocês têm pastel de palmito hoje'
    )
    await order.refresh()
    assert.isNull(order.whatsappFollowedAt)

    // The store doesn't send notices: no button, and the message isn't taken.
    account.notifyOrders = false
    await account.save()
    const page = await client.get(`/api/v1/public/orders/${order.publicToken}`)
    assert.isNull(page.body().data.whatsapp)
    await say(client, account, FOLLOW_TEXT)
    await order.refresh()
    assert.isNull(order.whatsappFollowedAt)
    assert.lengthOf(await WhatsAppMessage.query().where('kind', 'order_follow'), 1)
  })

  test('an older number (no ninth digit in its WhatsApp id) gets the answer and the notices on that id; saying no is not following; every notice off leaves it; a person talking sees it', async ({
    client,
    assert,
  }) => {
    fakeQueue()
    const { store, carne, account, cook } = await setup()
    const order = await place(client, store, [{ itemId: carne.id, quantity: 1 }])
    const OLD_ID = '551187654321'

    // Saying no, or asking for another change, goes to the attendant.
    await say(client, account, 'não quero acompanhar o pedido, quero cancelar', { from: OLD_ID })
    await order.refresh()
    assert.isNull(order.whatsappFollowedAt)

    await say(client, account, FOLLOW_TEXT, { from: OLD_ID })
    assert.equal(meta.graph.sent.at(-1)!.to, OLD_ID)
    assert.include(sent(-1).text!.body, 'Combinado')
    await order.refresh()
    assert.equal(order.whatsappWaId, OLD_ID)

    const line = await OrderItem.query().where({ orderId: order.id }).firstOrFail()
    const made = await client
      .post(`/api/v1/stores/${store.id}/kitchen/prepare`)
      .json({ units: [{ lineId: line.id, quantity: 1 }] })
      .loginAs(cook)
    made.assertStatus(200)
    await sendQueued()
    assert.equal(meta.graph.sent.at(-1)!.to, OLD_ID)
    assert.include(sent(-1).text!.body, 'pronto')

    // Every notice off: no button, and the message isn't taken.
    const sentBefore = meta.graph.sent.length
    account.notices = { preparing: false, ready: false, completed: false, cancelled: false }
    await account.save()
    const page = await client.get(`/api/v1/public/orders/${order.publicToken}`)
    assert.isNull(page.body().data.whatsapp)
    await say(client, account, FOLLOW_TEXT, { from: OLD_ID })
    assert.lengthOf(meta.graph.sent, sentBefore)

    // Notices on and a person talking to the customer: answered, and kept in their inbox.
    account.notices = {}
    account.attendantEnabled = true
    await account.save()
    const conversation = await WhatsAppConversation.create({
      storeId: store.id,
      phone: PHONE,
      waId: OLD_ID,
      state: 'human',
      humanUntil: DateTime.now().plus({ hours: 2 }),
      lastInboundAt: DateTime.now().minus({ minutes: 5 }),
    })
    await say(client, account, FOLLOW_TEXT, { from: OLD_ID })
    assert.include(sent(-1).text!.body, 'Combinado')
    const kept = await WhatsAppInboundMessage.query().where('conversationId', conversation.id)
    assert.deepEqual(
      kept.map((row) => [row.text, row.status]),
      [[FOLLOW_TEXT, 'ignored']]
    )
  })

  test('waiting for payment it can be followed; past the window nothing goes, a new message renews it, an older one never shortens it; "cancelado" is told', async ({
    client,
    assert,
  }) => {
    fakeQueue()
    const { store, carne, account } = await setup()
    const { default: OrderService } = await import('#services/order_service')
    const orders = await app.container.make(OrderService)
    const order = await place(client, store, [{ itemId: carne.id, quantity: 1 }])
    // A Pix waiting to be paid (the tests have no gateway: set as such).
    await Order.query().where('id', order.id).update({ status: 'pending_payment' })

    await say(client, account, FOLLOW_TEXT)
    assert.include(sent(0).text!.body, 'Assim que o pagamento for aprovado')

    // The window closed: the notice doesn't go.
    await Order.query()
      .where('id', order.id)
      .update({
        status: 'received',
        whatsappFollowedAt: DateTime.now().minus({ hours: 24 }).toJSDate(),
      })
    await order.refresh()
    const notices = await app.container.make(WhatsAppNoticeService)
    await Order.query().where('id', order.id).update({ status: 'preparing' })
    await order.refresh()
    assert.isNull(await notices.queueOrderNotice(order))

    // Asked again: followed anew, the order and where it is now.
    await say(client, account, FOLLOW_TEXT)
    await sendQueued()
    assert.include(sent(-2).text!.body, 'Combinado')
    assert.include(sent(-1).interactive!.body.text, 'Já estamos preparando')
    await order.refresh()
    const renewed = order.whatsappFollowedAt!

    // An older message delivered again leaves it.
    await say(client, account, FOLLOW_TEXT, { secondsAgo: 3600 })
    await order.refresh()
    assert.equal(order.whatsappFollowedAt!.toMillis(), renewed.toMillis())

    await orders.cancel(store.id, order.id)
    await sendQueued()
    assert.include(sent(-1).text!.body, 'foi *cancelado*')
  })

  test('an order cancelled while it waited for payment is not told "cancelado"; one message follows the latest three orders at most', async ({
    client,
    assert,
  }) => {
    fakeQueue()
    const { store, carne, account } = await setup()
    const { default: OrderService } = await import('#services/order_service')
    const orders = await app.container.make(OrderService)
    const placed = []
    for (let i = 0; i < 4; i++)
      placed.push(await place(client, store, [{ itemId: carne.id, quantity: 1 }]))
    // The oldest is a Pix never paid (the tests have no gateway: set as such).
    const [unpaid] = placed
    await Order.query().where('id', unpaid.id).update({ status: 'pending_payment' })

    await say(client, account, FOLLOW_TEXT)
    const answers = await WhatsAppMessage.query().where('kind', 'order_follow')
    assert.lengthOf(answers, 3)
    await unpaid.refresh()
    assert.isNull(unpaid.whatsappFollowedAt)

    // Followed by hand, then cancelled while still unpaid: nothing goes.
    await Order.query().where('id', unpaid.id).update({ whatsappFollowedAt: new Date() })
    await orders.cancel(store.id, unpaid.id)
    await sendQueued()
    assert.lengthOf(await WhatsAppMessage.query().where('kind', MessageKind.ORDER_CANCELLED), 0)
  })

  test('a message whose dispatch failed goes out on the next try; a job that gives up says so', async ({
    assert,
  }) => {
    const queue = fakeQueue()
    const { store } = await setup()
    // A row whose dispatch was lost (Redis down when it was queued).
    const lost = await WhatsAppMessage.create({
      storeId: store.id,
      kind: 'order_ready',
      dedupKey: 'order:lost:ready',
      to: PHONE,
      content: { type: 'text', body: 'Pronto!' },
      status: 'queued',
    })
    const service = await app.container.make(WhatsAppMessageService)
    const again = await service.queue({
      storeId: store.id,
      kind: 'order_ready',
      dedupKey: 'order:lost:ready',
      to: PHONE,
      content: lost.content,
    })
    assert.equal(again?.id, lost.id)
    queue.assertPushed('SendWhatsAppMessage', { payload: { messageId: lost.id } })

    await failJob(SendWhatsAppMessage, { messageId: lost.id }, new Error('Meta did not answer'))
    await lost.refresh()
    assert.equal(lost.status, 'failed')
    assert.equal(lost.errorTitle, NO_ANSWER)

    // Meta kept refusing it (a rate limit): its code stays, so the panel says why.
    const limited = await WhatsAppMessage.create({
      storeId: store.id,
      kind: 'order_ready',
      dedupKey: 'order:limited:ready',
      to: PHONE,
      content: lost.content,
      status: 'queued',
    })
    await failJob(
      SendWhatsAppMessage,
      { messageId: limited.id },
      new WhatsAppApiError('Rate limit hit', 400, 130429, null, 'Too many messages')
    )
    await limited.refresh()
    assert.equal(limited.status, 'failed')
    assert.equal(limited.errorCode, 130429)
    assert.equal(limited.errorTitle, 'Too many messages')
  })

  test('a payment problem is recorded and shown; the status webhook moves the message forward', async ({
    client,
    assert,
  }) => {
    fakeQueue()
    const { store, account } = await setup()
    const service = await app.container.make(WhatsAppMessageService)
    let n = 0
    const queue = () =>
      service.queue({
        storeId: store.id,
        kind: 'order_ready',
        dedupKey: `order:pay:${++n}`,
        to: PHONE,
        content: { type: 'text', body: 'Pronto!' },
      })

    await queue()
    meta.graph.failNextSend = new WhatsAppApiError('Payment issue', 400, 131042)
    await sendQueued()
    const failed = await WhatsAppMessage.firstOrFail()
    assert.equal(failed.status, 'failed')
    assert.equal(failed.errorCode, 131042)
    await account.refresh()
    assert.isNotNull(account.paymentIssueAt)

    // Meta not answering: the job throws so the queue retries it.
    await queue()
    meta.graph.failNextSend = new WhatsAppApiError('Meta did not answer', 0, null)
    const queued = await WhatsAppMessage.query().where('status', 'queued').firstOrFail()
    await assert.rejects(() => runJob(SendWhatsAppMessage, { messageId: queued.id }))
    await runJob(SendWhatsAppMessage, { messageId: queued.id })
    await queued.refresh()
    assert.equal(queued.status, 'sent')

    // Delivered, then a late "sent": it stays delivered, and payment is fine again.
    const status = (value: string) =>
      webhookBody(account.phoneNumberId, {
        statuses: [
          {
            id: queued.wamid,
            status: value,
            timestamp: '1749416383',
            recipient_id: PHONE,
          },
        ],
      })
    for (const value of ['delivered', 'sent']) {
      const { payload, signature } = status(value)
      const response = await client
        .post('/api/v1/webhooks/whatsapp')
        .header('x-hub-signature-256', signature)
        .json(payload)
      response.assertStatus(200)
    }
    await queued.refresh()
    assert.equal(queued.status, 'delivered')
    await account.refresh()
    assert.isNull(account.paymentIssueAt)
  })
})

test.group('WhatsApp webhook', (group) => {
  group.each.setup(() => emptyDatabase)
  useFakeGraph(group)

  test('a status before our send saved its wamid: 500 so Meta delivers it again; old unknown ids are ignored', async ({
    client,
  }) => {
    const { store } = await createMenuStore()
    const account = await connectStore(store)
    const status = (timestamp: number) =>
      webhookBody(account.phoneNumberId, {
        statuses: [{ id: 'wamid.NOT_SAVED_YET', status: 'failed', timestamp: String(timestamp) }],
      })
    const now = Math.floor(Date.now() / 1000)
    const early = status(now)
    const retried = await client
      .post('/api/v1/webhooks/whatsapp')
      .header('x-hub-signature-256', early.signature)
      .json(early.payload)
    retried.assertStatus(500)
    const old = status(now - 3600)
    const ignored = await client
      .post('/api/v1/webhooks/whatsapp')
      .header('x-hub-signature-256', old.signature)
      .json(old.payload)
    ignored.assertStatus(200)
  })

  test('statuses only move forward, also when "delivered" and "read" arrive at once', async ({
    client,
    assert,
  }) => {
    const { store } = await createMenuStore()
    const account = await connectStore(store)
    const messages = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        WhatsAppMessage.create({
          storeId: store.id,
          kind: MessageKind.ORDER_RECEIVED,
          dedupKey: `race:${index}`,
          to: '5511987654321',
          content: { type: 'text', text: 'oi' } as never,
          status: MessageStatus.SENT,
          wamid: `wamid.RACE_${index}`,
        })
      )
    )
    const post = (wamid: string, status: string) => {
      const { payload, signature } = webhookBody(account.phoneNumberId, {
        statuses: [{ id: wamid, status, timestamp: '1749416383', recipient_id: '5511987654321' }],
      })
      return client
        .post('/api/v1/webhooks/whatsapp')
        .header('x-hub-signature-256', signature)
        .json(payload)
    }
    await Promise.all(
      messages.flatMap((message) => [
        post(message.wamid!, 'read'),
        post(message.wamid!, 'delivered'),
      ])
    )
    for (const message of messages) {
      await message.refresh()
      assert.equal(message.status, 'read')
    }

    // A read message never goes back, whatever an older reading of the row said.
    const repo = await app.container.make(WhatsAppMessageRepository)
    assert.isFalse(await repo.advanceStatus(messages[0].id, MessageStatus.DELIVERED))
    assert.isFalse(await repo.advanceStatus(messages[0].id, MessageStatus.FAILED))
  })

  test("Meta's verification of our callback", async ({ client, assert }) => {
    const ok = await client.get('/api/v1/webhooks/whatsapp').qs({
      'hub.mode': 'subscribe',
      'hub.verify_token': VERIFY_TOKEN,
      'hub.challenge': '1158201444',
    })
    ok.assertStatus(200)
    assert.equal(ok.text(), '1158201444')

    const wrong = await client
      .get('/api/v1/webhooks/whatsapp')
      .qs({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' })
    wrong.assertStatus(403)
  })

  test("a body without a valid signature is refused; another product's number is ignored", async ({
    client,
  }) => {
    const { payload, signature } = webhookBody('999', { statuses: [] })
    const unsigned = await client.post('/api/v1/webhooks/whatsapp').json(payload)
    unsigned.assertStatus(401)
    const forged = await client
      .post('/api/v1/webhooks/whatsapp')
      .header('x-hub-signature-256', `sha256=${'0'.repeat(64)}`)
      .json(payload)
    forged.assertStatus(401)

    // Signed, but for a number no store here connected (Chatwoot's): 200, nothing done.
    const other = await client
      .post('/api/v1/webhooks/whatsapp')
      .header('x-hub-signature-256', signature)
      .json(payload)
    other.assertStatus(200)
  })
})
