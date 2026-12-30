import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import type { ApiClient } from '@japa/api-client'
import StoreRole from '#enums/store_role'
import StoreStatus from '#enums/store_status'
import SendWhatsAppMessage from '#jobs/send_whatsapp_message'
import RunAttendantTurn from '#jobs/run_attendant_turn'
import { WhatsAppApiError } from '#whatsapp/client'
import SaveWhatsAppMedia from '#jobs/save_whatsapp_media'
import AssistantUsage from '#models/assistant_usage'
import WhatsAppMediaService from '#services/whatsapp_media_service'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import Notification from '#models/notification'
import Order from '#models/order'
import type Store from '#models/store'
import type WhatsAppAccount from '#models/whatsapp_account'
import WhatsAppBotUsage from '#models/whatsapp_bot_usage'
import WhatsAppConversation from '#models/whatsapp_conversation'
import WhatsAppInboundMessage from '#models/whatsapp_inbound_message'
import Transcriber from '#attendant/transcriber'
import { TURN_TIMING } from '#attendant/turn_timing'
import WhatsAppMessage from '#models/whatsapp_message'
import WhatsAppMenuImageService, { MenuImageSource } from '#services/whatsapp_menu_image_service'
import { PHONE_DAILY_LIMIT } from '#services/whatsapp_attendant_turn'
import { say } from '#assistant/scripted_model'
import { createMenuStore, createStaff, linkUser } from '#tests/helpers/fixtures'
import { emptyDatabase } from '#tests/helpers/database'
import { failJob, fakeQueue, runJob } from '#tests/helpers/queue'
import { connectStore, useFakeGraph, webhookBody } from '#tests/helpers/fake_whatsapp'
import { testModel } from '#tests/helpers/assistant'

const FROM = '5511987654321'

/** Rows a query finds. */
async function count(query: PromiseLike<unknown[]>) {
  const rows = await query
  return rows.length
}

type Sent = { to: string; body: Record<string, any> }

/** What a sent message shows: a text's body, or an interactive's body and button ids. */
function shown(message: Sent): {
  text: string
  ids: string[]
  image: string | null
  cards?: string[]
  list?: string
} {
  if (message.body.type === 'text') {
    return { text: message.body.text.body as string, ids: [], image: null }
  }
  // A photo (a page of the menu): its media id.
  if (message.body.type === 'image') {
    return {
      text: (message.body.image.caption as string) ?? '',
      ids: [],
      image: message.body.image.id as string,
    }
  }
  const interactive = message.body.interactive
  // The menu's carousel: the first card's page, every card's link.
  if (interactive.type === 'carousel') {
    const cards = interactive.action.cards as any[]
    return {
      text: interactive.body.text as string,
      image: cards[0].header.image.id as string,
      ids: cards.map((card) => card.action.parameters.url as string),
      cards: cards.map((card) => card.header.image.id as string),
    }
  }
  // A list: its rows' ids.
  if (interactive.type === 'list') {
    return {
      text: interactive.body.text as string,
      image: null,
      ids: (interactive.action.sections as any[]).flatMap((section) =>
        section.rows.map((row: any) => row.id as string)
      ),
      list: interactive.action.button as string,
    }
  }
  return {
    text: interactive.body.text as string,
    /** The menu's picture on top (its media id). */
    image: (interactive.header?.image?.id as string | undefined) ?? null,
    ids:
      interactive.type === 'cta_url'
        ? [interactive.action.parameters.url as string]
        : (interactive.action.buttons ?? []).map((button: any) => button.reply.id as string),
  }
}

/**
 * The WhatsApp attendant (ADR 0030): rules, buttons, the AI with the
 * customer's tools, orders placed only by the customer's buttons, the
 * hand-over and the front of house's conversations.
 */
test.group('WhatsApp attendant', (group) => {
  group.each.setup(() => emptyDatabase)
  const meta = useFakeGraph(group)
  group.each.setup(() => () => app.container.restore(Transcriber))
  // Turns answer at once here; the test of the pause turns the wait back on.
  group.each.setup(() => {
    const timing = { ...TURN_TIMING }
    Object.assign(TURN_TIMING, { quiet: 0, tapQuiet: 0 })
    return () => {
      Object.assign(TURN_TIMING, timing)
    }
  })
  /** The web's menu picture: a few bytes, the same until a test changes it. */
  let picture = Buffer.from('png-menu-1')
  /** Pages that rendered when one didn't (null: the whole menu came). */
  let partial: Buffer[] | null = null
  /** How many pages the menu has (the cover is `picture`). */
  let pageCount = 1
  group.each.setup(() => {
    picture = Buffer.from('png-menu-1')
    partial = null
    pageCount = 1
    class FakeMenuPicture extends MenuImageSource {
      async pages() {
        const whole = Array.from({ length: pageCount }, (_, index) =>
          index === 0 ? picture : Buffer.from(`png-menu-page-${index + 1}`)
        )
        return partial ? { pages: partial, complete: false } : { pages: whole, complete: true }
      }
    }
    app.container.swap(MenuImageSource, () => new FakeMenuPicture())
    return () => app.container.restore(MenuImageSource)
  })

  let counter = 0
  /** A customer's message reaching the store's number, then its turn run. */
  async function customerSays(
    client: ApiClient,
    account: WhatsAppAccount,
    message: Record<string, unknown>,
    options: { id?: string; run?: boolean } = {}
  ) {
    const before = meta.graph.sent.length
    const { payload, signature } = webhookBody(account.phoneNumberId, {
      contacts: [{ wa_id: FROM, profile: { name: 'Ana Souza' } }],
      messages: [
        {
          from: FROM,
          id: options.id ?? `wamid.IN${++counter}`,
          timestamp: String(Math.floor(Date.now() / 1000)),
          ...message,
        },
      ],
    })
    const response = await client
      .post('/api/v1/webhooks/whatsapp')
      .header('x-hub-signature-256', signature)
      .json(payload)
    response.assertStatus(200)
    const conversation = await WhatsAppConversation.findBy('storeId', account.storeId)
    if (conversation && options.run !== false) {
      await runJob(RunAttendantTurn, { storeId: account.storeId, conversationId: conversation.id })
    }
    return meta.graph.sent.slice(before).map((sent) => shown(sent as Sent))
  }
  const says = (body: string) => ({ type: 'text', text: { body } })
  const taps = (id: string, title = 'Botão') => ({
    type: 'interactive',
    interactive: { type: 'button_reply', button_reply: { id, title } },
  })
  const picks = (id: string, title: string) => ({
    type: 'interactive',
    interactive: { type: 'list_reply', list_reply: { id, title } },
  })

  async function managerOf(store: Store) {
    const manager = await createStaff()
    await linkUser(store, manager, StoreRole.MANAGER)
    return manager
  }

  async function setup(attendant: Partial<WhatsAppAccount> = {}) {
    fakeQueue()
    const { store, carne, coca, catupiry } = await createMenuStore()
    const account = await connectStore(store, { attendantEnabled: true, ...attendant })
    return { store, carne, coca, catupiry, account }
  }

  test('off by default: messages are left to the store', async ({ client, assert }) => {
    const { account } = await setup({ attendantEnabled: false })
    const sent = await customerSays(client, account, says('oi'))
    assert.lengthOf(sent, 0)
    assert.equal(await count(WhatsAppConversation.query()), 0)
  })

  test('without the AI: the welcome with the menu, the menu card, the hours; Meta delivering twice answers once', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const hello = await customerSays(client, account, says('Oi, boa tarde'), { id: 'wamid.HELLO' })
    assert.lengthOf(hello, 1)
    assert.include(hello[0].text, 'Olá, Ana!')
    assert.include(hello[0].text, store.name)
    assert.deepEqual(hello[0].ids, ['menu', 'orders', 'hours'])
    // The first answer brings the menu's picture, uploaded once to the number.
    assert.equal(hello[0].image, 'uploaded-1')
    assert.lengthOf(meta.graph.uploads, 1)
    assert.equal(meta.graph.uploads[0].mimeType, 'image/png')
    // Read and "digitando…" first.
    assert.isTrue(meta.graph.called('markRead').some((call) => call.args[2] === 'wamid.HELLO'))

    const again = await customerSays(client, account, says('Oi, boa tarde'), { id: 'wamid.HELLO' })
    assert.lengthOf(again, 0)

    // The menu: its one page on top of the card with the link (a carousel needs two).
    const menu = await customerSays(client, account, taps('menu', 'Ver cardápio'))
    assert.lengthOf(menu, 1)
    // The same page: Meta's copy is sent again, nothing uploaded.
    assert.equal(menu[0].image, 'uploaded-1')
    assert.lengthOf(meta.graph.uploads, 1)
    assert.include(menu[0].text, 'Cardápio da')
    assert.match(menu[0].ids[0], new RegExp(`/${store.slug}$`))
    // Asked again a moment later (a tap while the page arrived): only the card.
    const menuAgain = await customerSays(client, account, taps('menu', 'Ver cardápio'))
    assert.lengthOf(menuAgain, 1)
    assert.include(menuAgain[0].text, 'Cardápio da')
    assert.isNull(menuAgain[0].image)

    const hours = await customerSays(client, account, says('vocês estão abertos?'))
    assert.include(hours[0].text, 'Abertos agora')
    // Not the first contact any more: a greeting gets the welcome without the picture.
    const again2 = await customerSays(client, account, says('oi'))
    assert.isNull(again2[0].image)

    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    assert.equal(conversation.phone, FROM)
    assert.equal(conversation.profileName, 'Ana Souza')
    assert.equal(await count(WhatsAppInboundMessage.query().where('status', 'handled')), 5)
  })

  test('the menu asked twice in one burst goes once; pages that failed are sent again', async ({
    client,
    assert,
  }) => {
    const { account } = await setup()
    await customerSays(client, account, taps('menu', 'Ver cardápio'), { run: false })
    const burst = await customerSays(client, account, says('manda o cardápio'))
    assert.lengthOf(
      burst.filter((sent) => sent.image),
      1
    )
    assert.lengthOf(
      burst.filter((sent) => sent.text?.includes('Cardápio da')),
      2
    )

    // The page never reached the customer: asked again, it goes again.
    await WhatsAppMessage.query().whereRaw("content->>'menu' = 'true'").update({ status: 'failed' })
    const again = await customerSays(client, account, taps('menu', 'Ver cardápio'))
    assert.equal(again[0].image, 'uploaded-1')
  })

  test('the menu of several pages goes as one carousel, to the customer and from the panel', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    pageCount = 12
    const menu = await customerSays(client, account, taps('menu', 'Ver cardápio'))
    // One message: a card per page, up to Meta's 10, each with the link.
    assert.lengthOf(menu, 1)
    assert.include(menu[0].text, 'Cardápio da')
    assert.deepEqual(
      menu[0].cards,
      Array.from({ length: 10 }, (_, index) => `uploaded-${index + 1}`)
    )
    assert.lengthOf(meta.graph.uploads, 10)
    assert.isTrue(menu[0].ids.every((url) => url.endsWith(`/${store.slug}`)))

    // Meta refused the carousel: the next ask sends the cover on the card, the link reaching them.
    await WhatsAppMessage.query().whereRaw("content->>'menu' = 'true'").update({ status: 'failed' })
    const fallback = await customerSays(client, account, taps('menu', 'Ver cardápio'))
    assert.lengthOf(fallback, 1)
    assert.isUndefined(fallback[0].cards)
    assert.equal(fallback[0].image, 'uploaded-1')
    assert.match(fallback[0].ids[0], new RegExp(`/${store.slug}$`))

    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    const cashier = await createStaff({ name: 'Bia' })
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    const url = `/api/v1/stores/${store.id}/conversations/${conversation.id}`
    const sent = await client
      .post(`${url}/messages`)
      .header('Idempotency-Key', randomUUID())
      .json({ menu: true })
      .loginAs(cashier)
    sent.assertStatus(200)
    assert.deepEqual(sent.body().data.menuCards, {
      pages: 10,
      label: 'Ver cardápio',
      url: menu[0].ids[0],
    })
    assert.include(sent.body().data.text, 'Cardápio da')
    assert.isNull(sent.body().data.link)
    assert.equal((meta.graph.sent.at(-1) as Sent).body.interactive.type, 'carousel')

    const detail = await client.get(url).loginAs(cashier)
    const data = detail.body().data
    // The panel's optimistic bubble is what goes.
    assert.deepEqual(data.menuPreview, {
      text: sent.body().data.text,
      link: null,
      list: null,
      menuImage: false,
      menuCards: sent.body().data.menuCards,
    })
    assert.lengthOf(
      data.messages.filter((message: any) => message.menuCards?.pages === 10),
      2
    )
  })

  test('menu pages: a page missing for a moment never replaces the whole menu', async ({
    assert,
  }) => {
    const { store, account } = await setup()
    const images = await app.container.make(WhatsAppMenuImageService)
    assert.deepEqual(await images.pages(store, account), ['uploaded-1'])

    // Half an hour later the menu changed, but its second page didn't render: the kept one stays.
    account.menuImageCheckedAt = DateTime.now().minus({ hours: 1 })
    await account.save()
    partial = [Buffer.from('png-menu-new')]
    assert.deepEqual(await images.pages(store, account), ['uploaded-1'])
    assert.lengthOf(meta.graph.uploads, 1)

    // Nothing kept (Meta's copies expired): the pages that rendered beat none, read again next time.
    account.menuImageUploadedAt = DateTime.now().minus({ days: 30 })
    await account.save()
    assert.deepEqual(await images.pages(store, account), ['uploaded-2'])
    assert.isTrue(account.menuImageCheckedAt! < DateTime.now().minus({ minutes: 30 }))
  })

  test('a burst is one turn: the turn waits for the customer to pause, a tap less', async ({
    client,
    assert,
  }) => {
    const { account } = await setup()
    Object.assign(TURN_TIMING, { quiet: 5, tapQuiet: 2, maxWait: 20 })
    const queue = fakeQueue()

    // "oi", then "quero pastel": the job comes before the pause, sends nothing and comes back.
    assert.lengthOf(await customerSays(client, account, says('oi')), 0)
    assert.lengthOf(await customerSays(client, account, says('quero ver o cardápio')), 0)
    queue.assertPushed('RunAttendantTurn')
    assert.equal(await count(WhatsAppInboundMessage.query().where('status', 'pending')), 2)

    // Quiet for 6 s: both are answered together, once.
    await db
      .from('whatsapp_inbound_messages')
      .update({ created_at: DateTime.now().minus({ seconds: 6 }).toJSDate() })
    const conversation = await WhatsAppConversation.findByOrFail('storeId', account.storeId)
    const before = meta.graph.sent.length
    await runJob(RunAttendantTurn, { storeId: account.storeId, conversationId: conversation.id })
    assert.isAbove(meta.graph.sent.length, before)
    assert.equal(await count(WhatsAppInboundMessage.query().where('status', 'handled')), 2)

    // A customer who never stops is answered 20 s after the first message.
    await customerSays(client, account, says('e bebida?'), { run: false })
    await db
      .from('whatsapp_inbound_messages')
      .where('status', 'pending')
      .update({ created_at: DateTime.now().minus({ seconds: 21 }).toJSDate() })
    await customerSays(client, account, says('tem coca?'))
    assert.equal(await count(WhatsAppInboundMessage.query().where('status', 'pending')), 0)
  })

  test('a redelivered message never answered gets its turn; reactions get no answer', async ({
    client,
    assert,
  }) => {
    const { account } = await setup()
    const dispatched: string[] = []
    const original = RunAttendantTurn.afterMessage
    RunAttendantTurn.afterMessage = async (conversationId: string) => {
      dispatched.push(conversationId)
    }
    try {
      // Saved, but the turn's dispatch was lost (the webhook answered 500): Meta delivers it again.
      await customerSays(client, account, says('oi'), { id: 'wamid.LOST', run: false })
      await customerSays(client, account, says('oi'), { id: 'wamid.LOST', run: false })
      assert.lengthOf(dispatched, 2)
      const answered = await customerSays(client, account, says('oi'), { id: 'wamid.LOST' })
      assert.lengthOf(answered, 1)
      // Answered: a later redelivery runs nothing.
      await customerSays(client, account, says('oi'), { id: 'wamid.LOST', run: false })
      assert.lengthOf(dispatched, 3)
    } finally {
      RunAttendantTurn.afterMessage = original
    }

    // A reaction (and taking it back) isn't the customer talking.
    const reacted = await customerSays(client, account, {
      type: 'reaction',
      reaction: { message_id: 'wamid.OUT1', emoji: '👍' },
    })
    const unreacted = await customerSays(client, account, {
      type: 'reaction',
      reaction: { message_id: 'wamid.OUT1', emoji: '' },
    })
    assert.lengthOf([...reacted, ...unreacted], 0)
    assert.equal(await count(WhatsAppInboundMessage.query()), 1)
  })

  test("with the AI: the cart through the tools, the API's summary and the order on the customer's tap, once", async ({
    client,
    assert,
  }) => {
    const { store, carne, coca, catupiry, account } = await setup({ attendantAi: true })
    const { turns } = testModel()
    const other = await createMenuStore()

    turns.push(
      [
        ...say.tool('adicionar_ao_pedido', {
          itemId: carne.id,
          quantity: 2,
          addonIds: [catupiry.id],
        }),
        ...say.tool('adicionar_ao_pedido', { itemId: coca.id, quantity: 1 }),
        // Another store's item: refused, the cart doesn't take it.
        ...say.tool('adicionar_ao_pedido', { itemId: other.carne.id, quantity: 1 }),
      ],
      say.tool('mostrar_resumo', {}),
      say.text('Confere o resumo aqui embaixo 👇')
    )
    const summary = await customerSays(client, account, says('2 de carne com catupiry e uma coca'))
    assert.lengthOf(summary, 2)
    assert.equal(summary[0].text, 'Confere o resumo aqui embaixo 👇')
    assert.include(summary[1].text, '2x Pastel de Carne')
    assert.include(summary[1].text, '_Catupiry_')
    assert.include(summary[1].text, '1x Coca-Cola')
    // (15 + 3) × 2 + 6, priced by the API.
    assert.match(summary[1].text, /Total: R\$\s42,00/)
    const confirm = summary[1].ids[0]
    assert.match(confirm, /^confirm:\d+$/)

    let conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    assert.lengthOf(conversation.cart, 2)
    assert.isAbove(conversation.aiMessages.length, 2)
    const usage = await WhatsAppBotUsage.findByOrFail('storeId', store.id)
    assert.equal(usage.kind, 'chat')
    assert.isAbove(usage.inputTokens, 0)

    // Only the counter here: "Confirmar" places it at once.
    const placed = await customerSays(client, account, taps(confirm, 'Confirmar'))
    assert.lengthOf(placed, 1)
    const order = await Order.query().where('storeId', store.id).preload('items').firstOrFail()
    assert.include(placed[0].text, `#${order.number}`)
    assert.match(placed[0].ids[0], new RegExp(`/pedido/${order.publicToken}$`))
    assert.equal(order.channel, 'online')
    assert.equal(order.customerName, 'Ana Souza')
    assert.equal(order.customerPhone, FROM)
    assert.equal(order.paymentMethod, 'counter')
    assert.equal(order.total, 42)
    // Talking to the store already: the order is followed there at once.
    assert.isNotNull(order.whatsappFollowedAt)
    assert.lengthOf(order.items, 2)

    conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    assert.lengthOf(conversation.cart, 0)
    // The same tap again (one way to pay): the same order, nothing new is ordered.
    const again = await customerSays(client, account, taps(confirm, 'Confirmar'))
    assert.include(again[0].text, `#${order.number}`)
    // The payment button of that version (a retry): the same order.
    const version = Number(confirm.split(':')[1])
    // A button older than that (the cart changed after it): refused.
    const older = await customerSays(client, account, taps(`confirm:${version - 1}`, 'Confirmar'))
    assert.include(older[0].text, 'versão anterior')
    const repeat = await customerSays(
      client,
      account,
      taps(`pay:counter:${version}`, 'Pagar na retirada')
    )
    assert.include(repeat[0].text, `#${order.number}`)
    // Another payment button of that version: the order as it was placed (paid at the counter).
    const otherTap = await customerSays(client, account, taps(`pay:pix:${version}`, 'Pix'))
    assert.equal(otherTap[0].text, repeat[0].text)
    // Paid on the card machine at pickup since: still the same order, not an old button.
    await Order.query().where('id', order.id).update({ paymentMethod: 'point' })
    await Order.query().where('id', order.id).update({ paymentStatus: 'paid' })
    const afterPoint = await customerSays(client, account, taps(`pay:card:${version}`, 'Cartão'))
    assert.include(afterPoint[0].text, `#${order.number}`)
    assert.include(afterPoint[0].text, 'Pagamento recebido')
    assert.equal(await count(Order.query().where('storeId', store.id)), 1)
  })

  test('asking for a person: the bot steps aside, tells the front of house and keeps quiet until resumed', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const manager = await createStaff()
    await linkUser(store, manager, StoreRole.MANAGER)
    const cashier = await createStaff()
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    const cook = await createStaff()
    await linkUser(store, cook, StoreRole.KITCHEN)

    const handed = await customerSays(client, account, says('quero falar com um atendente'))
    assert.include(handed[0].text, 'chamei alguém da equipe')
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    assert.equal(conversation.state, 'human')
    const told = await Notification.query().where('type', 'whatsapp.handoff')
    assert.sameMembers(
      told.map((row) => row.userId),
      [manager.id, cashier.id]
    )

    // A person has it: nothing is answered, but the message is kept for them.
    const quiet = await customerSays(client, account, says('oi?'))
    assert.lengthOf(quiet, 0)

    const list = await client.get(`/api/v1/stores/${store.id}/conversations`).loginAs(cashier)
    list.assertStatus(200)
    assert.equal(list.body().data[0].state, 'human')
    assert.equal(list.body().data[0].phone, '(11) •••••-4321')
    const detail = await client
      .get(`/api/v1/stores/${store.id}/conversations/${conversation.id}`)
      .loginAs(cashier)
    assert.deepEqual(
      detail.body().data.messages.map((message: any) => message.from),
      ['customer', 'bot', 'customer']
    )

    const resumed = await client
      .post(`/api/v1/stores/${store.id}/conversations/${conversation.id}/resume`)
      .loginAs(cashier)
    resumed.assertStatus(200)
    assert.equal(resumed.body().data.state, 'bot')
    const back = await customerSays(client, account, says('cardápio'))
    // The menu: its page on top of the card.
    assert.lengthOf(back, 1)

    const paused = await client
      .post(`/api/v1/stores/${store.id}/conversations/${conversation.id}/pause`)
      .loginAs(manager)
    assert.equal(paused.body().data.state, 'human')

    // The kitchen doesn't answer customers; another store's member can't see it.
    const kitchen = await client.get(`/api/v1/stores/${store.id}/conversations`).loginAs(cook)
    kitchen.assertStatus(403)
    const outsider = await createStaff()
    const elsewhere = await createMenuStore()
    await linkUser(elsewhere.store, outsider, StoreRole.MANAGER)
    // Through their own store, this conversation isn't there: read, pause, resume or mark seen.
    const theirs = `/api/v1/stores/${elsewhere.store.id}/conversations/${conversation.id}`
    const foreignDetail = await client.get(theirs).loginAs(outsider)
    foreignDetail.assertStatus(404)
    for (const action of ['pause', 'resume', 'seen']) {
      const foreign = await client.post(`${theirs}/${action}`).loginAs(outsider)
      foreign.assertStatus(404)
    }
    // Through this store, none of it: not a member.
    const ours = `/api/v1/stores/${store.id}`
    const notMember = await client.get(`${ours}/conversations`).loginAs(outsider)
    notMember.assertStatus(403)
    const notMemberDetail = await client
      .get(`${ours}/conversations/${conversation.id}`)
      .loginAs(outsider)
    notMemberDetail.assertStatus(403)
    const notMemberStatus = await client.get(`${ours}/whatsapp/attendant`).loginAs(outsider)
    notMemberStatus.assertStatus(403)
    // The usage is the managers' (the kitchen isn't even front of house).
    const kitchenStatus = await client.get(`${ours}/whatsapp/attendant`).loginAs(cook)
    kitchenStatus.assertStatus(403)
  })

  test('with the store closed, asking for a person says when someone will answer', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    store.status = StoreStatus.CLOSED
    await store.save()
    // Closed by hand, the opening unknown: the team was told, write again once it opens; 12 hours.
    const handed = await customerSays(client, account, says('quero falar com um atendente'))
    assert.include(handed[0].text, 'Estamos fechados agora.')
    assert.include(handed[0].text, 'Quando abrirmos, é só mandar uma mensagem')
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    assert.equal(conversation.state, 'human')
    assert.isBelow(
      conversation.humanUntil!.toMillis(),
      DateTime.now().plus({ hours: 12, minutes: 1 }).toMillis()
    )

    // Closed for two days on a schedule: past the 24-hour window nobody could write to them
    // then, so the same (with when it opens), and no longer pause.
    await store
      .merge({
        status: StoreStatus.OPEN,
        scheduleEnabled: true,
        openingHours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
          day,
          opens: '00:00',
          closes: '23:59',
        })),
        closedUntil: DateTime.now().plus({ days: 2 }),
      })
      .save()
    await client
      .post(`/api/v1/stores/${store.id}/conversations/${conversation.id}/resume`)
      .loginAs(await managerOf(store))
    const later = await customerSays(client, account, says('falar com atendente'))
    assert.include(later[0].text, '(abrimos ')
    assert.include(later[0].text, 'Quando abrirmos, é só mandar uma mensagem')
    await conversation.refresh()
    assert.isBelow(
      conversation.humanUntil!.toMillis(),
      DateTime.now().plus({ hours: 12, minutes: 1 }).toMillis()
    )

    // A longer pause (closed until it opens) isn't cut short by someone answering or taking it.
    const longer = DateTime.now().plus({ hours: 20 })
    conversation.humanUntil = longer
    await conversation.save()
    const manager = await managerOf(store)
    const reply = await client
      .post(`/api/v1/stores/${store.id}/conversations/${conversation.id}/messages`)
      .header('Idempotency-Key', randomUUID())
      .json({ text: 'Te respondo quando abrirmos!' })
      .loginAs(manager)
    reply.assertStatus(200)
    await client
      .post(`/api/v1/stores/${store.id}/conversations/${conversation.id}/pause`)
      .loginAs(manager)
    await conversation.refresh()
    assert.equal(conversation.humanUntil!.toMillis(), longer.toMillis())
  })

  test('asking about an order follows it: its next notices come to the chat, once', async ({
    client,
    assert,
  }) => {
    const { store, carne, account } = await setup()
    const cook = await createStaff()
    await linkUser(store, cook, StoreRole.KITCHEN)
    const placed = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer: { name: 'Ana Souza', phone: '(11) 98765-4321' },
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 1 }],
    })
    placed.assertStatus(200)
    const order = await Order.findByOrFail('publicToken', placed.body().data.publicToken)
    assert.isNull(order.whatsappFollowedAt)

    // "Cadê meu pedido" (rules): its status, and the promise of the notice.
    const status = await customerSays(client, account, says('cadê meu pedido?'))
    assert.include(status[0].text, `Pedido #${order.number}`)
    assert.include(status[0].text, 'Te aviso por aqui quando ficar pronto')
    await order.refresh()
    assert.isNotNull(order.whatsappFollowedAt)
    assert.equal(order.whatsappWaId, FROM)

    // The kitchen finishes it: "pronto" comes to the chat, once.
    const [line] = await order.related('items').query()
    const before = meta.graph.sent.length
    const done = await client
      .post(`/api/v1/stores/${store.id}/kitchen/prepare`)
      .json({ units: [{ lineId: line.id, quantity: 1 }] })
      .loginAs(cook)
    done.assertStatus(200)
    const queued = await WhatsAppMessage.query().where({ orderId: order.id, status: 'queued' })
    assert.lengthOf(queued, 1)
    for (const message of queued) await runJob(SendWhatsAppMessage, { messageId: message.id })
    const ready = meta.graph.sent.slice(before).map((sent) => shown(sent as Sent))
    assert.lengthOf(ready, 1)
    assert.include(ready[0].text, 'pronto para retirar')

    // "Pronto" turned off: still followed (the other notices go), but nothing promised.
    account.notices = { ready: false }
    await account.save()
    const third = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer: { name: 'Ana Souza', phone: '(11) 98765-4321' },
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 1 }],
    })
    third.assertStatus(200)
    const noReady = await customerSays(client, account, says('meu pedido'))
    assert.notInclude(noReady[0].text, 'Te aviso')

    // A store without notices: the status, no promise, nothing followed.
    account.notifyOrders = false
    await account.save()
    const other = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer: { name: 'Ana Souza', phone: '(11) 98765-4321' },
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 1 }],
    })
    const second = await Order.findByOrFail('publicToken', other.body().data.publicToken)
    const quiet = await customerSays(client, account, says('meu pedido'))
    assert.include(quiet[0].text, `Pedido #${second.number}`)
    assert.notInclude(quiet[0].text, 'Te aviso')
    await second.refresh()
    assert.isNull(second.whatsappFollowedAt)
  })

  test('with the AI: the order they name is followed, and without a "pronto" its page goes as a button', async ({
    client,
    assert,
  }) => {
    const { store, carne, account } = await setup({ attendantAi: true })
    const { turns } = testModel()
    const place = async () => {
      const placed = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
        customer: { name: 'Ana Souza', phone: '(11) 98765-4321' },
        paymentMethod: 'counter',
        lines: [{ itemId: carne.id, quantity: 1 }],
      })
      placed.assertStatus(200)
      return await Order.findByOrFail('publicToken', placed.body().data.publicToken)
    }
    const first = await place()
    const second = await place()

    // Only looking (a re-order): nothing followed, no button.
    turns.push(say.tool('meus_pedidos', { acompanhar: false }))
    turns.push(say.text('Seu último pedido foi um Pastel de Carne. Quer repetir?'))
    const looked = await customerSays(client, account, says('quero o mesmo do último'))
    assert.deepEqual(looked.at(-1)!.ids, [])
    await second.refresh()
    assert.isNull(second.whatsappFollowedAt)

    // "Pedido #N agora! … me avisa?": followed, and the answer may promise it.
    turns.push(say.tool('meus_pedidos', { acompanhar: true, numero: first.number }))
    turns.push(say.text(`Combinado! Te aviso por aqui quando o #${first.number} ficar pronto.`))
    const followed = await customerSays(client, account, says(`Pedido #${first.number}, me avisa?`))
    assert.include(followed.at(-1)!.text, 'Te aviso por aqui')
    assert.deepEqual(followed.at(-1)!.ids, [])
    await first.refresh()
    assert.isNotNull(first.whatsappFollowedAt)

    // The store sends no "pronto": the answer goes with the named order's page (not the latest).
    account.notices = { ready: false }
    await account.save()
    turns.push(say.tool('meus_pedidos', { acompanhar: true, numero: first.number }))
    turns.push(
      say.text('A loja não manda o aviso de pronto por aqui, mas no botão abaixo dá para pedir.')
    )
    const noReady = await customerSays(client, account, says('me avisa quando ficar pronto?'))
    const card = noReady.at(-1)!
    assert.include(card.text, 'no botão abaixo')
    assert.lengthOf(card.ids, 1)
    assert.include(card.ids[0], `/pedido/${first.publicToken}`)

    // An old order with the same number (numbers start again every day): today's is the one.
    const old = await place()
    await Order.query()
      .where('id', old.id)
      .update({
        number: second.number,
        businessDate: DateTime.now().minus({ days: 3 }).toISODate(),
        status: 'completed',
      })
    turns.push(say.tool('meus_pedidos', { acompanhar: true, numero: second.number }))
    turns.push(say.text('Toque no botão abaixo para pedir o aviso.'))
    const sameNumber = await customerSays(client, account, says(`pedido #${second.number}?`))
    assert.include(sameNumber.at(-1)!.ids[0], `/pedido/${second.publicToken}`)

    // With quick replies too, the button goes on its own after them.
    turns.push([
      ...say.tool('meus_pedidos', { acompanhar: true }),
      ...say.tool('sugerir_respostas', { opcoes: ['Ver cardápio'] }),
    ])
    turns.push(say.text('Toque no botão para pedir o aviso na página do pedido.'))
    const both = await customerSays(client, account, says('cadê meu pedido?'))
    assert.include(both.at(-1)!.text, 'Avisar quando ficar pronto')
    assert.lengthOf(both.at(-1)!.ids, 1)
    assert.include(both.at(-1)!.ids[0], second.publicToken)
    assert.isTrue(both.some((message) => message.text.includes('Toque no botão')))
  })

  test('with the AI: an order named past the latest few is followed too', async ({
    client,
    assert,
  }) => {
    const { store, carne, account } = await setup({ attendantAi: true })
    const { turns } = testModel()
    const placed: Order[] = []
    for (let i = 0; i < 4; i++) {
      const response = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
        customer: { name: 'Ana Souza', phone: '(11) 98765-4321' },
        paymentMethod: 'counter',
        lines: [{ itemId: carne.id, quantity: 1 }],
      })
      placed.push(await Order.findByOrFail('publicToken', response.body().data.publicToken))
    }
    const [oldest] = placed
    turns.push(say.tool('meus_pedidos', { acompanhar: true, numero: oldest.number }))
    turns.push(say.text(`Combinado! Te aviso quando o #${oldest.number} ficar pronto.`))
    const answer = await customerSays(client, account, says(`pedido #${oldest.number}, me avisa?`))
    assert.deepEqual(answer.at(-1)!.ids, [])
    await oldest.refresh()
    assert.isNotNull(oldest.whatsappFollowedAt)
  })

  test('with the AI: a number not found still follows the order going, and says so', async ({
    client,
    assert,
  }) => {
    const { store, carne, account } = await setup({ attendantAi: true })
    const { turns } = testModel()
    const response = await client.post(`/api/v1/public/menu/${store.slug}/orders`).json({
      customer: { name: 'Ana Souza', phone: '(11) 98765-4321' },
      paymentMethod: 'counter',
      lines: [{ itemId: carne.id, quantity: 1 }],
    })
    const order = await Order.findByOrFail('publicToken', response.body().data.publicToken)
    turns.push(say.tool('meus_pedidos', { acompanhar: true, numero: order.number + 50 }))
    turns.push(say.text('Não achei esse número, mas o seu pedido de agora está sendo acompanhado.'))
    await customerSays(client, account, says(`pedido #${order.number + 50}, me avisa?`))
    await order.refresh()
    assert.isNotNull(order.whatsappFollowedAt)
    const conversation = await WhatsAppConversation.findByOrFail('storeId', account.storeId)
    assert.include(JSON.stringify(conversation.aiMessages), `Nenhum pedido #${order.number + 50}`)
  })

  test('with the AI: the menu card before the answer, and quick replies read back as words', async ({
    client,
    assert,
  }) => {
    const { account } = await setup({ attendantAi: true })
    const { turns } = testModel()
    turns.push(
      [
        ...say.tool('enviar_cardapio', {}),
        ...say.tool('sugerir_respostas', { opcoes: ['Pastel de carne', 'Ver bebidas'] }),
      ],
      say.text('Hoje o mais pedido é o *Pastel de Carne* (R$ 15,00). Quer um?')
    )
    const answer = await customerSays(client, account, says('o que vocês têm de bom?'))
    assert.lengthOf(answer, 2)
    assert.equal(answer[0].image, 'uploaded-1')
    assert.include(answer[0].text, 'Cardápio da')
    assert.include(answer[1].text, 'mais pedido')
    assert.deepEqual(answer[1].ids, ['say:0', 'say:1'])

    // The tap arrives as the customer's words for the model.
    turns.push(say.text('Perfeito! Com qual queijo?'))
    const next = await customerSays(client, account, taps('say:0', 'Pastel de carne'))
    assert.equal(next[0].text, 'Perfeito! Com qual queijo?')
    const conversation = await WhatsAppConversation.findByOrFail('storeId', account.storeId)
    const lastUser = conversation.aiMessages.filter((message) => message.role === 'user').at(-1)
    assert.include(String(lastUser?.content), 'Pastel de carne')
  })

  test('lists: the menu asked again opens its categories, a category answers its items; more than three suggestions go in a list', async ({
    client,
    assert,
  }) => {
    const { store, carne, account } = await setup({ attendantAi: true })
    const { turns } = testModel()
    await customerSays(client, account, taps('menu', 'Ver cardápio'))
    const again = await customerSays(client, account, taps('menu', 'Ver cardápio'))
    assert.lengthOf(again, 1)
    assert.equal(again[0].list, 'Ver categorias')
    assert.include(again[0].text, store.slug)
    const category = again[0].ids.find((id) => id === `cat:${carne.categoryId}`)
    assert.exists(category)

    const items = await customerSays(client, account, picks(category!, 'Pastéis'))
    assert.lengthOf(items, 1)
    assert.include(items[0].text, carne.name)
    assert.include(items[0].text, 'monto o pedido')
    // A category that isn't there any more (or made up): the menu as it is now.
    const gone = await customerSays(client, account, picks('cat:999999', 'Sumiu'))
    assert.lengthOf(gone, 1)
    assert.equal(gone[0].list, 'Ver categorias')

    turns.push(
      say.tool('sugerir_respostas', {
        opcoes: ['Carne', 'Queijo', 'Frango', 'Pizza', 'Palmito'],
      }),
      say.text('Qual sabor vai ser?')
    )
    const flavors = await customerSays(client, account, says('quero um pastel'))
    assert.equal(flavors[0].list, 'Ver opções')
    assert.deepEqual(flavors[0].ids, ['say:0', 'say:1', 'say:2', 'say:3', 'say:4'])

    // The panel shows the list's button and its rows.
    const cashier = await createStaff()
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    const detail = await client
      .get(`/api/v1/stores/${store.id}/conversations/${conversation.id}`)
      .loginAs(cashier)
    assert.deepEqual(detail.body().data.messages.at(-1).list, {
      label: 'Ver opções',
      rows: ['Carne', 'Queijo', 'Frango', 'Pizza', 'Palmito'],
    })
  })

  test('replies quote a message: the team answers one, the customer answers ours; only this conversation', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const cashier = await createStaff({ name: 'Bia' })
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    await customerSays(client, account, says('tem pastel de queijo?'), { id: 'wamid.ASK' })
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    const url = `/api/v1/stores/${store.id}/conversations/${conversation.id}`
    const detail = async () => {
      const response = await client.get(url).loginAs(cashier)
      return response.body().data
    }
    let data = await detail()
    const asked = data.messages.find((message: any) => message.text === 'tem pastel de queijo?')

    // The team answers that message: sent with Meta's context, shown with the quote.
    const answer = await client
      .post(`${url}/messages`)
      .header('Idempotency-Key', randomUUID())
      .json({ text: 'Temos sim!', replyTo: asked.id })
      .loginAs(cashier)
    answer.assertStatus(200)
    assert.deepEqual((meta.graph.sent.at(-1) as Sent).body.context, { message_id: 'wamid.ASK' })
    data = await detail()
    const ours = data.messages.at(-1)
    assert.deepEqual(ours.replyTo, {
      id: asked.id,
      from: 'customer',
      author: conversation.profileName,
      text: 'tem pastel de queijo?',
    })

    // The customer answers ours (their context is our wamid).
    const ourRow = await WhatsAppMessage.findOrFail(ours.id.slice(4))
    const ourWamid = ourRow.wamid!
    await customerSays(client, account, {
      ...says('quero 2'),
      context: { from: '5511900000000', id: ourWamid },
    })
    data = await detail()
    const theirs = data.messages.find((message: any) => message.text === 'quero 2')
    assert.equal(theirs.replyTo.id, ours.id)
    assert.equal(theirs.replyTo.text, 'Temos sim!')
    // One quoting a message we don't list: "Mensagem anterior".
    await customerSays(client, account, {
      ...says('e esse?'),
      context: { from: FROM, id: 'wamid.LONG_AGO' },
    })
    data = await detail()
    assert.deepEqual(data.messages.find((message: any) => message.text === 'e esse?').replyTo, {
      id: null,
      from: null,
      author: null,
      text: 'Mensagem anterior',
    })
    // One quoting an order notice: named by its kind.
    await WhatsAppMessage.create({
      storeId: store.id,
      kind: 'order_ready',
      dedupKey: 'order:x:ready',
      to: FROM,
      wamid: 'wamid.READY',
      content: { type: 'template', name: 'rm_pedido_pronto_v1', params: {} },
      status: 'delivered',
    })
    await customerSays(client, account, {
      ...says('já vou buscar'),
      context: { from: FROM, id: 'wamid.READY' },
    })
    data = await detail()
    assert.deepEqual(
      data.messages.find((message: any) => message.text === 'já vou buscar').replyTo,
      { id: null, from: 'bot', author: null, text: '🔔 Aviso do pedido' }
    )

    // A photo answers a message too.
    const photo = await client
      .post(`${url}/attachments`)
      .header('Idempotency-Key', randomUUID())
      .file('file', Buffer.from('fake-jpeg'), { filename: 'pastel.JPG' })
      .field('replyTo', asked.id)
      .loginAs(cashier)
    photo.assertStatus(200)
    assert.deepEqual((meta.graph.sent.at(-1) as Sent).body.context, { message_id: 'wamid.ASK' })

    // A message of another conversation (or made up, or one that never reached Meta) can't be quoted.
    const other = await createMenuStore()
    const otherAccount = await connectStore(other.store, { attendantEnabled: true })
    const sends = meta.graph.sent.length
    for (const replyTo of ['in-999999999', `out-${randomUUID()}`]) {
      const refused = await client
        .post(`${url}/messages`)
        .header('Idempotency-Key', randomUUID())
        .json({ text: 'Oi', replyTo })
        .loginAs(cashier)
      refused.assertStatus(422)
      assert.equal(refused.body().code, 'E_REPLY_NOT_FOUND')
    }
    const withMenu = await client
      .post(`${url}/messages`)
      .header('Idempotency-Key', randomUUID())
      .json({ menu: true, replyTo: asked.id })
      .loginAs(cashier)
    withMenu.assertStatus(422)
    // Neither a text nor the menu: refused, not a crash.
    const nothing = await client.post(`${url}/messages`).json({ menu: false }).loginAs(cashier)
    nothing.assertStatus(422)
    const malformed = await client
      .post(`${url}/messages`)
      .json({ text: 'Oi', replyTo: 'drop table' })
      .loginAs(cashier)
    malformed.assertStatus(422)
    assert.equal(meta.graph.sent.length, sends)
    assert.exists(otherAccount)
  })

  test('the inbox is paginated: the panel grows its page, the counters cover them all', async ({
    client,
    assert,
  }) => {
    const { store } = await setup()
    const cashier = await createStaff()
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    for (const [index, minutes] of [30, 20, 10].entries()) {
      await WhatsAppConversation.create({
        storeId: store.id,
        phone: `5511900000${index}0`,
        waId: `5511900000${index}0`,
        state: 'bot',
        lastInboundAt: DateTime.now().minus({ minutes }),
      })
    }
    const url = `/api/v1/stores/${store.id}/conversations`
    const first = await client.get(`${url}?perPage=2`).loginAs(cashier)
    first.assertStatus(200)
    assert.lengthOf(first.body().data, 2)
    assert.deepInclude(first.body().meta, { total: 3, perPage: 2, unread: 3 })
    // The newest first; the next page has the one left.
    assert.equal(first.body().data[0].phone, '(11) •••••-0020')
    const next = await client.get(`${url}?perPage=2&page=2`).loginAs(cashier)
    assert.lengthOf(next.body().data, 1)
    assert.equal(next.body().data[0].phone, '(11) •••••-0000')
  })

  test('the inbox: waiting means unanswered, archived ones leave it until the customer writes, unread again on demand', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const cashier = await createStaff({ name: 'Bia' })
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    const url = `/api/v1/stores/${store.id}/conversations`
    const inbox = async (filter = 'all') => {
      const response = await client.get(`${url}?filter=${filter}`).loginAs(cashier)
      response.assertStatus(200)
      return response.body() as { data: any[]; meta: any }
    }

    // Asking for a person: waiting.
    await customerSays(client, account, says('quero falar com um atendente'))
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    let list = await inbox()
    assert.isTrue(list.data[0].waiting)
    assert.deepInclude(list.meta, { waiting: 1, unread: 1, archived: 0 })
    const waitingOnly = await inbox('human')
    assert.lengthOf(waitingOnly.data, 1)

    // A reply that didn't go answers nobody: still waiting, since the message that asked.
    const handedOver = await WhatsAppConversation.findOrFail(conversation.id)
    const asked = handedOver.waitingSince!
    meta.graph.failNextSend = new WhatsAppApiError('Message undeliverable', 400, 131026)
    const failed = await client
      .post(`${url}/${conversation.id}/messages`)
      .header('Idempotency-Key', randomUUID())
      .json({ text: 'Oi?' })
      .loginAs(cashier)
    assert.equal(failed.body().data.status, 'failed')
    list = await inbox()
    assert.isTrue(list.data[0].waiting)
    assert.equal(list.data[0].waitingSince, asked.toISO())

    // A person answers: still theirs, no longer waiting; the customer writes again: waiting.
    const answered = await client
      .post(`${url}/${conversation.id}/messages`)
      .header('Idempotency-Key', randomUUID())
      .json({ text: 'Oi, Ana! Sou a Bia.' })
      .loginAs(cashier)
    answered.assertStatus(200)
    list = await inbox()
    assert.equal(list.data[0].state, 'human')
    assert.isFalse(list.data[0].waiting)
    assert.equal(list.meta.waiting, 0)
    const stillWaiting = await inbox('human')
    assert.lengthOf(stillWaiting.data, 0)
    // A message written before the answer that only arrives now, and Meta delivering it
    // again: the team's answer came after it, so nobody waits.
    const late = String(Math.floor(Date.now() / 1000) - 60)
    for (let i = 0; i < 2; i++) {
      await customerSays(
        client,
        account,
        { ...says('alô?'), timestamp: late },
        { id: 'wamid.LATE' }
      )
    }
    const lateList = await inbox()
    assert.isFalse(lateList.data[0].waiting)
    // Anything the customer sends counts, a location too.
    await customerSays(client, account, {
      type: 'location',
      location: { latitude: -23.5, longitude: -46.6 },
    })
    const located = await inbox()
    assert.isTrue(located.data[0].waiting)
    assert.equal(located.data[0].lastText, '📎 Mensagem')
    await client
      .post(`${url}/${conversation.id}/messages`)
      .header('Idempotency-Key', randomUUID())
      .json({ text: 'Recebi!' })
      .loginAs(cashier)
    const received = await inbox()
    assert.isFalse(received.data[0].waiting)
    // Meta reports later that it didn't go: waiting again, from the location.
    const sentReply = await WhatsAppMessage.query()
      .where({ conversationId: conversation.id, kind: 'staff_reply' })
      .orderBy('createdAt', 'desc')
      .firstOrFail()
    const told = await metaTells(client, account, sentReply.wamid!, 'failed')
    told.assertStatus(200)
    const undelivered = await inbox()
    assert.isTrue(undelivered.data[0].waiting)
    assert.equal(undelivered.data[0].waitingSince, located.data[0].waitingSince)
    await customerSays(client, account, says('obrigada!'))
    const wroteAgain = await inbox()
    assert.isTrue(wroteAgain.data[0].waiting)

    // Given back to the bot, then taken over while quiet: nobody waits for anything.
    await client.post(`${url}/${conversation.id}/resume`).loginAs(cashier)
    await client.post(`${url}/${conversation.id}/pause`).loginAs(cashier)
    const takenOver = await inbox()
    assert.equal(takenOver.data[0].state, 'human')
    assert.isFalse(takenOver.data[0].waiting)
    assert.isNull(takenOver.data[0].waitingSince)
    await customerSays(client, account, says('oi'))
    // A pause that ran out while the customer waited, taken again: it doesn't say they waited all along.
    const waitedLong = await inbox()
    assert.isTrue(waitedLong.data[0].waiting)
    await WhatsAppConversation.query()
      .where('id', conversation.id)
      .update({ humanUntil: DateTime.now().minus({ minutes: 1 }).toJSDate() })
    await client.post(`${url}/${conversation.id}/pause`).loginAs(cashier)
    const pausedAgain = await inbox()
    assert.isFalse(pausedAgain.data[0].waiting)
    await customerSays(client, account, says('oi'))

    // Read, then unread again on demand (repeating it is harmless).
    await client.post(`${url}/${conversation.id}/seen`).loginAs(cashier)
    const readAll = await inbox()
    assert.equal(readAll.meta.unread, 0)
    for (let i = 0; i < 2; i++) {
      const unread = await client.post(`${url}/${conversation.id}/unread`).loginAs(cashier)
      unread.assertStatus(200)
      assert.isTrue(unread.body().data.unread)
    }
    const unreadAgain = await inbox()
    assert.equal(unreadAgain.meta.unread, 1)

    // The customer wrote after what the panel showed: it stays in the inbox.
    const stale = await client
      .post(`${url}/${conversation.id}/archive`)
      .json({ seenUpTo: DateTime.now().minus({ hours: 1 }).toISO() })
      .loginAs(cashier)
    stale.assertStatus(200)
    assert.isFalse(stale.body().data.archived)

    // Archived: out of the inbox and its counters, in "Arquivadas".
    const archived = await client.post(`${url}/${conversation.id}/archive`).loginAs(cashier)
    archived.assertStatus(200)
    assert.isTrue(archived.body().data.archived)
    list = await inbox()
    assert.lengthOf(list.data, 0)
    assert.deepInclude(list.meta, { waiting: 0, unread: 0, archived: 1 })
    const unreadList = await inbox('unread')
    assert.lengthOf(unreadList.data, 0)
    const archivedList = await inbox('archived')
    assert.lengthOf(archivedList.data, 1)
    // A search finds it anyway, marked archived.
    const searched = await client.get(`${url}?search=Ana`).loginAs(cashier)
    assert.lengthOf(searched.body().data, 1)
    assert.isTrue(searched.body().data[0].archived)
    // Repeating it keeps the first time.
    const archivedRow = await WhatsAppConversation.findOrFail(conversation.id)
    const first = archivedRow.archivedAt!
    await client.post(`${url}/${conversation.id}/archive`).loginAs(cashier)
    const archivedAgain = await WhatsAppConversation.findOrFail(conversation.id)
    assert.equal(archivedAgain.archivedAt!.toMillis(), first.toMillis())

    // The customer's next message brings it back.
    await customerSays(client, account, says('oi de novo'))
    list = await inbox()
    assert.lengthOf(list.data, 1)
    assert.isFalse(list.data[0].archived)
    assert.equal(list.meta.archived, 0)

    // Or the team does.
    await client.post(`${url}/${conversation.id}/archive`).loginAs(cashier)
    const back = await client.post(`${url}/${conversation.id}/unarchive`).loginAs(cashier)
    back.assertStatus(200)
    assert.isFalse(back.body().data.archived)

    // Another store's member can't touch it, through either store; the kitchen isn't front of house.
    const outsider = await createStaff()
    const elsewhere = await createMenuStore()
    await linkUser(elsewhere.store, outsider, StoreRole.MANAGER)
    for (const action of ['archive', 'unarchive', 'unread']) {
      const theirs = await client
        .post(`/api/v1/stores/${elsewhere.store.id}/conversations/${conversation.id}/${action}`)
        .loginAs(outsider)
      theirs.assertStatus(404)
      const ours = await client.post(`${url}/${conversation.id}/${action}`).loginAs(outsider)
      ours.assertStatus(403)
    }
    const cook = await createStaff()
    await linkUser(store, cook, StoreRole.KITCHEN)
    const kitchen = await client.post(`${url}/${conversation.id}/archive`).loginAs(cook)
    kitchen.assertStatus(403)
    const untouched = await WhatsAppConversation.findOrFail(conversation.id)
    assert.isNull(untouched.archivedAt)
  })

  test('a person answers from the panel: the bot steps aside, the reply is sent once, the window is kept', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const cashier = await createStaff({ name: 'Bia' })
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    const cook = await createStaff()
    await linkUser(store, cook, StoreRole.KITCHEN)
    await customerSays(client, account, says('oi'))
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    const url = `/api/v1/stores/${store.id}/conversations/${conversation.id}`

    let list = await client.get(`/api/v1/stores/${store.id}/conversations`).loginAs(cashier)
    assert.isTrue(list.body().data[0].unread)
    assert.equal(list.body().meta.unread, 1)
    const seen = await client.post(`${url}/seen`).loginAs(cashier)
    seen.assertStatus(200)
    list = await client
      .get(`/api/v1/stores/${store.id}/conversations?filter=unread`)
      .loginAs(cashier)
    assert.lengthOf(list.body().data, 0)

    // Written before it was opened but arriving after (sent offline): unread again.
    await customerSays(client, account, {
      ...says('tô sem sinal'),
      timestamp: String(Math.floor(Date.now() / 1000) - 120),
    })
    list = await client
      .get(`/api/v1/stores/${store.id}/conversations?filter=unread`)
      .loginAs(cashier)
    assert.lengthOf(list.body().data, 1)
    assert.equal(list.body().meta.unread, 1)
    await client.post(`${url}/seen`).loginAs(cashier)

    const before = meta.graph.sent.length
    const replyKey = randomUUID()
    const sent = await client
      .post(`${url}/messages`)
      .header('Idempotency-Key', replyKey)
      .json({ text: 'Oi! Aqui é a Bia, posso ajudar?' })
      .loginAs(cashier)
    sent.assertStatus(200)
    assert.equal(sent.body().data.from, 'staff')
    assert.equal(sent.body().data.author, 'Bia')
    // The inbox knows who of the team wrote it ("Você:" only for them).
    const afterReply = await client.get(`/api/v1/stores/${store.id}/conversations`).loginAs(cashier)
    assert.deepInclude(afterReply.body().data[0], { lastFrom: 'staff', lastAuthorId: cashier.id })
    assert.equal(sent.body().data.status, 'sent')
    // The same request again (a retry): the same message, sent once.
    const repeated = await client
      .post(`${url}/messages`)
      .header('Idempotency-Key', replyKey)
      .json({ text: 'Oi! Aqui é a Bia, posso ajudar?' })
      .loginAs(cashier)
    assert.equal(repeated.body().data.id, sent.body().data.id)
    assert.equal(meta.graph.sent.length, before + 1)

    // The bot steps aside while a person talks.
    await conversation.refresh()
    assert.equal(conversation.state, 'human')
    const quiet = await customerSays(client, account, says('quero um pastel'))
    assert.lengthOf(quiet, 0)

    const menu = await client.post(`${url}/messages`).json({ menu: true }).loginAs(cashier)
    menu.assertStatus(200)
    assert.equal(menu.body().data.link.label, 'Abrir cardápio')

    const detail = await client.get(url).loginAs(cashier)
    const data = detail.body().data
    // The menu's one page went on top of its card ("tô sem sinal" was answered by the bot).
    assert.deepEqual(
      data.messages.map((message: any) => message.from),
      ['customer', 'bot', 'customer', 'bot', 'staff', 'customer', 'staff']
    )
    assert.isTrue(data.messages.at(-1).menuImage)
    assert.isNull(data.messages.at(-1).menuCards)
    assert.isNull(data.messages.at(-1).media)
    assert.equal(data.fullPhone, '(11) 98765-4321')
    assert.include(data.menuImageUrl, `/${store.slug}/cardapio.png`)
    assert.equal(data.lastFrom, 'staff')
    assert.lengthOf(data.orders, 0)

    const empty = await client.post(`${url}/messages`).json({}).loginAs(cashier)
    empty.assertStatus(422)
    const kitchen = await client.post(`${url}/messages`).json({ text: 'oi' }).loginAs(cook)
    kitchen.assertStatus(403)
    const outsider = await createStaff()
    const elsewhere = await createMenuStore()
    await linkUser(elsewhere.store, outsider, StoreRole.MANAGER)
    const foreign = await client
      .post(`/api/v1/stores/${elsewhere.store.id}/conversations/${conversation.id}/messages`)
      .json({ text: 'oi' })
      .loginAs(outsider)
    foreign.assertStatus(404)

    // 24 hours after the customer's last message only they can reopen it.
    conversation.lastInboundAt = conversation.lastInboundAt.minus({ hours: 25 })
    await conversation.save()
    const late = await client.post(`${url}/messages`).json({ text: 'Ainda aí?' }).loginAs(cashier)
    late.assertStatus(409)
    assert.equal(late.body().code, 'E_WINDOW_CLOSED')
    // The text and the menu (its page on top of the card).
    assert.equal(await count(WhatsAppMessage.query().where('kind', 'staff_reply')), 2)
  })

  /** Echoes of the WhatsApp Business app (coexistence) reaching the webhook. */
  async function phoneSends(
    client: ApiClient,
    account: WhatsAppAccount,
    echoes: Record<string, unknown>[],
    expected = 200
  ) {
    const { payload, signature } = webhookBody(
      account.phoneNumberId,
      {
        contacts: [{ wa_id: FROM }],
        message_echoes: echoes.map((echo) => ({
          from: '551133334444',
          to: FROM,
          timestamp: String(Math.floor(Date.now() / 1000)),
          ...echo,
        })),
      },
      'smb_message_echoes'
    )
    const response = await client
      .post('/api/v1/webhooks/whatsapp')
      .header('x-hub-signature-256', signature)
      .json(payload)
    response.assertStatus(expected)
  }

  /** Meta's status of a message, through the webhook. */
  async function metaTells(
    client: ApiClient,
    account: WhatsAppAccount,
    id: string,
    status: string
  ) {
    const body = webhookBody(account.phoneNumberId, {
      statuses: [
        { id, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: FROM },
      ],
    })
    return await client
      .post('/api/v1/webhooks/whatsapp')
      .header('x-hub-signature-256', body.signature)
      .json(body.payload)
  }

  test('messages the store sends from its phone (coexistence) join the conversation and pause the bot', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const cashier = await createStaff({ name: 'Bia' })
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    const earlier = String(Math.floor(Date.now() / 1000) - 60)
    await customerSays(client, account, { ...says('oi'), timestamp: earlier })
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    const url = `/api/v1/stores/${store.id}/conversations/${conversation.id}`
    // Written by a person half a minute after the customer, before what they say next.
    const typed = String(Math.floor(Date.now() / 1000) - 30)
    const echo = (id: string, body: string) => ({
      id,
      type: 'text',
      text: { body },
      timestamp: typed,
    })

    const before = meta.graph.sent.length
    await phoneSends(client, account, [echo('wamid.PHONE1', 'Oi Ana, já te atendo!')])
    // Delivered again by Meta: kept once.
    await phoneSends(client, account, [echo('wamid.PHONE1', 'Oi Ana, já te atendo!')])
    // Nothing goes out from us.
    assert.equal(meta.graph.sent.length, before)
    assert.equal(await count(WhatsAppMessage.query().where('kind', 'phone_reply')), 1)

    let detail = await client.get(url).loginAs(cashier)
    let last = detail.body().data.messages.at(-1)
    assert.deepInclude(last, {
      from: 'staff',
      author: 'Celular da loja',
      fromPhone: true,
      text: 'Oi Ana, já te atendo!',
      status: 'sent',
    })
    // The inbox shows it as the team's, and the store read the conversation.
    const inbox = async () => {
      const response = await client.get(`/api/v1/stores/${store.id}/conversations`).loginAs(cashier)
      return response.body().data[0]
    }
    let summary = await inbox()
    assert.deepInclude(summary, {
      lastFrom: 'staff',
      lastAuthorId: null,
      lastText: 'Oi Ana, já te atendo!',
      unread: false,
      state: 'human',
    })

    // Meta's ticks reach it like ours.
    const read = await metaTells(client, account, 'wamid.PHONE1', 'read')
    read.assertStatus(200)

    // The bot keeps quiet while the store talks from the phone.
    const quiet = await customerSays(client, account, says('quero um pastel'))
    assert.lengthOf(quiet, 0)

    // A photo by its caption; an edit changes the message it names; reactions are left out.
    await phoneSends(client, account, [
      { id: 'wamid.PHONE2', type: 'image', image: { id: 'media-1', caption: 'Olha o pastel' } },
      {
        id: 'wamid.PHONE3',
        type: 'edit',
        edit: {
          original_message_id: 'wamid.PHONE1',
          message: { type: 'text', text: { body: 'Oi Ana! Já te atendo.' } },
        },
      },
      { id: 'wamid.PHONE4', type: 'reaction', reaction: { emoji: '👍' } },
    ])
    detail = await client.get(url).loginAs(cashier)
    const phone = detail.body().data.messages.filter((message: any) => message.fromPhone)
    assert.deepEqual(
      phone.map((message: any) => [message.text, message.status]),
      [
        ['Oi Ana! Já te atendo.', 'read'],
        ['📷 Olha o pastel', 'sent'],
      ]
    )
    // Deleted: the thread and the inbox's preview say so.
    await phoneSends(client, account, [
      { id: 'wamid.PHONE5', type: 'revoke', revoke: { original_message_id: 'wamid.PHONE2' } },
    ])
    detail = await client.get(url).loginAs(cashier)
    last = detail.body().data.messages.at(-1)
    // The team still reads what it said.
    assert.include(last, { text: '📷 Olha o pastel', deleted: true, edited: false })
    assert.isTrue(phone[0].edited)
    summary = await inbox()
    assert.equal(summary.lastText, '🚫 Mensagem apagada')

    // The phone edits a reply sent from the panel too (the app shows ours).
    const sent = await client
      .post(`${url}/messages`)
      .json({ text: 'Sai em 10 min' })
      .loginAs(cashier)
    sent.assertStatus(200)
    const panelReply = await WhatsAppMessage.findOrFail(sent.body().data.id.slice('out-'.length))
    await phoneSends(client, account, [
      {
        id: 'wamid.PHONE6',
        type: 'edit',
        edit: {
          original_message_id: panelReply.wamid,
          message: { type: 'text', text: { body: 'Sai em 15 min' } },
        },
      },
    ])
    detail = await client.get(url).loginAs(cashier)
    assert.deepInclude(detail.body().data.messages.at(-1), {
      text: 'Sai em 15 min',
      author: 'Bia',
      fromPhone: false,
    })
    summary = await inbox()
    assert.equal(summary.lastText, 'Sai em 15 min')

    // A change that arrives before its message waits for it.
    await phoneSends(client, account, [
      { id: 'wamid.PHONE7', type: 'revoke', revoke: { original_message_id: 'wamid.LATER' } },
    ])
    await phoneSends(client, account, [echo('wamid.LATER', 'Esqueci de avisar...')])
    detail = await client.get(url).loginAs(cashier)
    assert.deepInclude(detail.body().data.messages.at(-1), {
      text: 'Esqueci de avisar...',
      deleted: true,
      fromPhone: true,
    })

    // It isn't sent again from the panel.
    const row = await WhatsAppMessage.findByOrFail('wamid', 'wamid.PHONE2')
    row.status = 'failed'
    await row.save()
    const retry = await client.post(`${url}/messages/${row.id}/retry`).loginAs(cashier)
    retry.assertStatus(409)
    assert.equal(retry.body().code, 'E_SENT_FROM_PHONE')

    // Someone who never wrote to the store: no conversation is started, and
    // the message's statuses aren't mistaken for ours not saved yet.
    await phoneSends(client, account, [
      { ...echo('wamid.PHONE8', 'Promoção hoje!'), to: '5511912345678' },
    ])
    assert.equal(await count(WhatsAppConversation.query().where('storeId', store.id)), 1)
    assert.isNull(await WhatsAppMessage.findBy('wamid', 'wamid.PHONE8'))
    const notKept = await metaTells(client, account, 'wamid.PHONE8', 'delivered')
    notKept.assertStatus(200)
    const unknown = await metaTells(client, account, 'wamid.UNKNOWN', 'delivered')
    unknown.assertStatus(500)
  })

  /** What Meta sends when the customer edits or deletes a message of theirs. */
  const edits = (original: string, body: string, at = 0) => ({
    type: 'edit',
    edit: { original_message_id: original, message: { type: 'text', text: { body } } },
    timestamp: String(Math.floor(Date.now() / 1000) + at),
  })
  const deletes = (original: string) => ({
    type: 'revoke',
    revoke: { original_message_id: original },
  })

  test('a message the customer edits or deletes changes in place and is never answered again', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const cashier = await createStaff()
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    const thread = async () => {
      const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
      const url = `/api/v1/stores/${store.id}/conversations/${conversation.id}`
      const response = await client.get(url).loginAs(cashier)
      const { messages } = response.body().data
      return messages
        .filter((row: any) => row.from === 'customer')
        .map((row: any) => [row.text, row.deleted ? 'apagada' : row.edited ? 'editada' : ''])
    }

    const answer = await customerSays(client, account, says('vocês estão abertos'), { id: 'w.1' })
    assert.lengthOf(answer, 1)
    assert.lengthOf(
      await customerSays(client, account, edits('w.1', 'vocês estão abertos?'), { id: 'w.1e' }),
      0
    )
    assert.deepEqual(await thread(), [['vocês estão abertos?', 'editada']])
    // An older edit delivered late changes nothing.
    await customerSays(client, account, edits('w.1', 'vocês estao', -60), { id: 'w.1old' })
    assert.deepEqual(await thread(), [['vocês estão abertos?', 'editada']])
    // Numbers that get it only as "unsupported": left out too.
    const unsupported = { type: 'unsupported', unsupported: { type: 'edit' } }
    assert.lengthOf(await customerSays(client, account, unsupported), 0)
    assert.lengthOf(await thread(), 1)

    // Still waiting for its turn: answered once, as it reads now.
    await customerSays(client, account, says('oi'), { id: 'w.2', run: false })
    const corrected = await customerSays(client, account, edits('w.2', 'vocês estão abertos?'))
    assert.lengthOf(corrected, 1)
    assert.include(corrected[0].text, 'Abertos agora')

    // Deleted before the answer: nothing goes; deleted after, only the thread changes.
    await customerSays(client, account, says('oi'), { id: 'w.3', run: false })
    assert.lengthOf(await customerSays(client, account, deletes('w.3')), 0)
    assert.lengthOf(await customerSays(client, account, deletes('w.1')), 0)
    assert.deepEqual(await thread(), [
      ['vocês estão abertos?', 'apagada'],
      ['vocês estão abertos?', 'editada'],
      ['oi', 'apagada'],
    ])
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    assert.equal(conversation.lastText, '🚫 Mensagem apagada')

    // The change came first: the message is already deleted when it gets here.
    await customerSays(client, account, deletes('w.4'))
    assert.lengthOf(await customerSays(client, account, says('oi'), { id: 'w.4' }), 0)
    const now = await thread()
    assert.deepEqual(now.at(-1), ['oi', 'apagada'])
  })

  test('the AI hears of an edited message with the next words, once', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup({ attendantAi: true })
    const { turns } = testModel()
    turns.push(say.text('Dois pastéis de quê?'), say.text('Três de carne!'), say.text('Certo.'))
    const words = 'separa dois pastéis pra mim por favor'
    assert.lengthOf(await customerSays(client, account, says(words), { id: 'w.1' }), 1)
    assert.lengthOf(
      await customerSays(client, account, edits('w.1', words.replace('dois', 'três'))),
      0
    )
    await customerSays(client, account, says('todos de carne, sem cebola'))
    await customerSays(client, account, says('e pode ser pra viagem mesmo'))
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    const told = conversation.aiMessages.filter((one) =>
      JSON.stringify(one.content).includes('O cliente corrigiu a mensagem')
    )
    assert.lengthOf(told, 1)
    const content = told[0].content as string
    assert.include(content, 'para "separa três pastéis pra mim por favor".]\ntodos de carne')
  })

  test('corrections the AI is not told: written to a person, before a cancelled order, from another day', async ({
    client,
    assert,
  }) => {
    const { store, carne, account } = await setup({ attendantAi: true })
    const { turns } = testModel()
    const conversation = () => WhatsAppConversation.findByOrFail('storeId', store.id)
    const told = async () => {
      const { aiMessages } = await conversation()
      return JSON.stringify(aiMessages).includes('corrigiu a mensagem')
    }
    turns.push(
      say.tool('adicionar_ao_pedido', { itemId: carne.id, quantity: 2, addonIds: [] }),
      say.text('Dois de carne.')
    )
    await customerSays(client, account, says('separa dois de carne pra mim'), { id: 'w.1' })
    await customerSays(client, account, edits('w.1', 'separa três de carne pra mim'))
    const { cartVersion } = await conversation()
    await customerSays(client, account, taps(`cancel:${cartVersion}`, 'Cancelar'))
    // Changed only after the cancellation: nothing to ask for either.
    await customerSays(client, account, edits('w.1', 'separa quatro de carne pra mim'))
    turns.push(say.text('Temos sim!'))
    await customerSays(client, account, says('vocês têm coca gelada hoje'), { id: 'w.2' })
    assert.isFalse(await told())

    // To a person: theirs to read.
    const paused = await conversation()
    await paused.merge({ state: 'human', humanUntil: DateTime.now().plus({ hours: 1 }) }).save()
    await customerSays(client, account, says('quero duas coxinhas'), { id: 'w.3' })
    await customerSays(client, account, edits('w.3', 'quero três coxinhas'))
    await paused.merge({ state: 'bot', humanUntil: null }).save()
    turns.push(say.text('Oi de novo!'))
    await customerSays(client, account, says('voltei, tem alguma promoção'))
    assert.isFalse(await told())

    // Quiet for hours: it starts over, without yesterday's corrections.
    await customerSays(client, account, edits('w.2', 'vocês têm suco gelado hoje'))
    const quiet = await conversation()
    await quiet.merge({ lastInboundAt: DateTime.now().minus({ hours: 13 }) }).save()
    turns.push(say.text('Bom dia!'), say.text('Certo.'))
    await customerSays(client, account, says('bom dia, queria ver uns sabores'))
    await customerSays(client, account, says('qual o mais pedido da casa'))
    assert.isFalse(await told())
    assert.lengthOf(turns, 0)
  })

  test('edited or deleted while the bot answers: the answer starts over, or none goes', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup({ attendantAi: true })
    const { turns } = testModel()
    /** Meta tells the change once the turn has read the messages. */
    const meanwhile = (change: Record<string, unknown>) => {
      const markRead = meta.graph.markRead.bind(meta.graph)
      meta.graph.markRead = async () => {
        meta.graph.markRead = markRead
        await customerSays(client, account, change, { run: false })
      }
    }
    // An earlier message, changed while a later one is answered.
    turns.push(say.text('Qual sabor você quer?'))
    await customerSays(client, account, says('queria um pastel bem grande'), { id: 'w.0' })

    turns.push(say.text('Dois de carne, certo?'), say.text('Três de carne, certo?'))
    meanwhile(edits('w.1', 'separa três de carne'))
    const redone = await customerSays(client, account, says('separa dois de carne'), { id: 'w.1' })
    assert.deepEqual(
      redone.map((sent) => sent.text),
      ['Três de carne, certo?']
    )
    // The first answer was written and dropped.
    assert.lengthOf(turns, 0)

    turns.push(say.text('Anotado.'))
    meanwhile(edits('w.0', 'queria um pastel pequeno'))
    await customerSays(client, account, says('e uma coca bem gelada'), { id: 'w.2' })
    const history = async () => {
      const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
      return JSON.stringify(conversation.aiMessages)
    }
    const remembered = await history()
    assert.notInclude(remembered, 'separa dois')
    assert.include(remembered, 'coca bem gelada')
    // The earlier one, changed while another was answered: told with the next words.
    turns.push(say.text('Só isso.'))
    await customerSays(client, account, says('só isso mesmo, obrigada'))
    assert.include(await history(), 'bem grande\\" para \\"queria um pastel pequeno')

    turns.push(say.text('Não era para sair.'))
    meanwhile(deletes('w.3'))
    assert.lengthOf(
      await customerSays(client, account, says('mensagem errada, foi mal'), { id: 'w.3' }),
      0
    )
    assert.notInclude(await history(), 'foi mal')
  })

  test('deleted: an audio being heard is not answered, and Meta delivering again changes nothing', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const voice = { type: 'audio', audio: { id: 'media-1', voice: true } }
    let hearing = async () => {}
    class HearingTranscriber extends Transcriber {
      providerFor() {
        return 'openai' as const
      }
      async transcribe() {
        await hearing()
        return { text: 'que horas vocês abrem?', model: 'openai:gpt-4o-mini-transcribe' }
      }
    }
    app.container.swap(Transcriber, () => new HearingTranscriber())
    meta.graph.media.set('media-1', Buffer.from('fake-ogg'))
    hearing = async () => {
      await customerSays(client, account, deletes('w.1'), { run: false })
    }
    assert.lengthOf(await customerSays(client, account, voice, { id: 'w.1' }), 0)
    const row = await WhatsAppInboundMessage.findByOrFail('wamid', 'w.1')
    assert.isNotNull(row.deletedAt)
    assert.equal(row.text, 'que horas vocês abrem?')

    // Heard for the team, then deleted: the inbox says so, the thread keeps it for them.
    hearing = async () => {}
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    await conversation
      .merge({ state: 'human', humanUntil: DateTime.now().plus({ hours: 1 }) })
      .save()
    await customerSays(client, account, voice, { id: 'w.2' })
    const heard = await WhatsAppInboundMessage.findByOrFail('wamid', 'w.2')
    await runJob(SaveWhatsAppMedia, { storeId: store.id, inboundId: heard.id })
    await conversation.refresh()
    assert.equal(conversation.lastText, '🎤 que horas vocês abrem?')
    await customerSays(client, account, deletes('w.2'))
    await conversation.refresh()
    assert.lengthOf(await db.from('whatsapp_media').where('inbound_message_id', heard.id), 1)
    assert.equal(conversation.lastText, '🚫 Mensagem apagada')

    await customerSays(client, account, voice, { id: 'w.2' })
    await conversation.refresh()
    assert.equal(conversation.lastText, '🚫 Mensagem apagada')
  })

  test('deleted before the bot read it: the audio is kept for the team; past the limit, an answer started over says so again', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const voice = (id: string) => ({ type: 'audio', audio: { id, voice: true } })
    class LimitTranscriber extends Transcriber {
      providerFor() {
        return 'openai' as const
      }
      async transcribe() {
        return { text: 'oi', model: 'openai:gpt-4o-mini-transcribe' }
      }
    }
    app.container.swap(Transcriber, () => new LimitTranscriber())
    await customerSays(client, account, voice('media-1'), { id: 'w.1', run: false })
    const row = await WhatsAppInboundMessage.findByOrFail('wamid', 'w.1')
    const queue = fakeQueue()
    await customerSays(client, account, deletes('w.1'), { run: false })
    queue.assertPushed('SaveWhatsAppMedia', { payload: { storeId: store.id, inboundId: row.id } })

    await WhatsAppBotUsage.createMany(
      Array.from({ length: PHONE_DAILY_LIMIT }, () => ({
        storeId: store.id,
        conversationId: row.conversationId,
        kind: 'transcription' as const,
        model: 'openai:gpt-4o-mini-transcribe',
      }))
    )
    meta.graph.media.set('media-2', Buffer.from('fake-ogg'))
    await customerSays(client, account, says('oi'), { id: 'w.2', run: false })
    const markRead = meta.graph.markRead.bind(meta.graph)
    meta.graph.markRead = async () => {
      meta.graph.markRead = markRead
      await customerSays(client, account, edits('w.2', 'vocês estão abertos?'), { run: false })
    }
    const sent = await customerSays(client, account, voice('media-2'), { id: 'w.3' })
    const texts = sent.map((one) => one.text)
    assert.isTrue(texts.some((text) => text.includes('não consigo ouvir mais áudios')))
    assert.isTrue(texts.some((text) => text.includes('Abertos agora')))
  })

  test("with a person: the customer's edit shows, without waiting or unread again; other stores untouched", async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    await customerSays(client, account, says('quero 2 pastel'), { id: 'w.1' })
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    await conversation
      .merge({ state: 'human', humanUntil: DateTime.now().plus({ hours: 1 }), waitingSince: null })
      .save()
    const received = conversation.lastReceivedAt?.toMillis()
    assert.lengthOf(await customerSays(client, account, edits('w.1', 'quero 3 pastéis')), 0)
    await conversation.refresh()
    assert.isNull(conversation.waitingSince)
    assert.equal(conversation.lastReceivedAt?.toMillis(), received)
    const row = await WhatsAppInboundMessage.findByOrFail('wamid', 'w.1')
    assert.equal(row.text, 'quero 3 pastéis')

    const other = await createMenuStore()
    const theirs = await connectStore(other.store, {
      attendantEnabled: true,
      phoneNumberId: '555000999',
    })
    await customerSays(client, theirs, deletes('w.1'), { run: false })
    await row.refresh()
    assert.equal(row.text, 'quero 3 pastéis')
  })

  test("from the phone: the app's greeting doesn't take over, and a late one keeps the customer's news", async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const cashier = await createStaff()
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    await customerSays(client, account, says('oi'), { run: false })
    // The app's greeting goes out with the customer's message.
    await phoneSends(client, account, [
      { id: 'wamid.HELLO', type: 'text', text: { body: 'Olá! Responderemos em breve.' } },
    ])
    let conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    assert.equal(conversation.state, 'bot')
    assert.isNull(conversation.seenAt)
    assert.equal(conversation.lastText, 'Olá! Responderemos em breve.')

    // Written a minute ago, delivered after the customer's newer message.
    await customerSays(client, account, says('tem pastel de queijo?'), { run: false })
    await phoneSends(client, account, [
      {
        id: 'wamid.LATE',
        type: 'text',
        text: { body: 'Pode vir!' },
        timestamp: String(Math.floor(Date.now() / 1000) - 60),
      },
    ])
    conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    // A person did write: the bot steps aside, for 12 hours from then.
    assert.equal(conversation.state, 'human')
    assert.isBelow(
      conversation.humanUntil!.toMillis(),
      DateTime.now().plus({ hours: 12 }).toMillis()
    )
    assert.deepInclude(
      { lastText: conversation.lastText, lastFrom: conversation.lastFrom },
      { lastText: 'tem pastel de queijo?', lastFrom: 'customer' }
    )
    const list = await client.get(`/api/v1/stores/${store.id}/conversations`).loginAs(cashier)
    assert.isTrue(list.body().data[0].unread)
  })

  test("from the phone: echoes that beat the customer's message wait for it; nothing kept with the attendant off", async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const now = Math.floor(Date.now() / 1000)
    // A new customer: the app's greeting arrives before their first message.
    await phoneSends(client, account, [
      {
        id: 'wamid.GREET',
        type: 'text',
        text: { body: 'Olá! Já te respondemos.' },
        timestamp: String(now),
      },
    ])
    assert.equal(await count(WhatsAppConversation.query().where('storeId', store.id)), 0)
    // Fixed on the phone while it waits: it joins with the fix.
    await phoneSends(client, account, [
      {
        id: 'wamid.GREETFIX',
        type: 'edit',
        timestamp: String(now + 1),
        edit: {
          original_message_id: 'wamid.GREET',
          message: { type: 'text', text: { body: 'Olá! Já te respondemos 😊' } },
        },
      },
    ])
    // Its ticks wait with it.
    const read = await metaTells(client, account, 'wamid.GREET', 'read')
    read.assertStatus(200)
    const welcome = await customerSays(client, account, { ...says('oi'), timestamp: String(now) })
    let conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    // Kept once the conversation exists, and the bot still welcomes them.
    const greeting = await WhatsAppMessage.findByOrFail('wamid', 'wamid.GREET')
    assert.equal(
      greeting.content.type === 'text' && greeting.content.body,
      'Olá! Já te respondemos 😊'
    )
    assert.equal(greeting.status, 'read')
    assert.equal(conversation.state, 'bot')
    assert.isAbove(welcome.length, 0)

    // Later, the greeting again beats a message Meta delivers late: the pause it
    // took is given back when the message arrives.
    const later = now + 3600
    await phoneSends(client, account, [
      {
        id: 'wamid.GREET2',
        type: 'text',
        text: { body: 'Olá! Já te respondemos.' },
        timestamp: String(later),
      },
    ])
    await conversation.refresh()
    assert.equal(conversation.state, 'human')
    const answer = await customerSays(client, account, {
      ...says('tem pastel?'),
      timestamp: String(later),
    })
    await conversation.refresh()
    assert.equal(conversation.state, 'bot')
    assert.isAbove(answer.length, 0)

    // A person on the phone paused it; the greeting that beats the next message
    // gives back that pause, not the bot.
    await phoneSends(client, account, [
      {
        id: 'wamid.PERSON',
        type: 'text',
        text: { body: 'Já separo!' },
        timestamp: String(later + 100),
      },
    ])
    await phoneSends(client, account, [
      { id: 'wamid.GREET3', type: 'text', text: { body: 'Olá!' }, timestamp: String(later + 200) },
    ])
    await customerSays(client, account, { ...says('obrigado'), timestamp: String(later + 199) })
    await conversation.refresh()
    assert.equal(conversation.state, 'human')
    assert.equal(conversation.humanUntil?.toSeconds(), later + 100 + 12 * 3600)

    // Editing a message the store sent to someone who never wrote: nothing to do, no retry.
    await phoneSends(client, account, [
      { id: 'wamid.NEWS', to: '5511912345678', type: 'text', text: { body: 'Promoção!' } },
    ])
    await phoneSends(client, account, [
      {
        id: 'wamid.NEWS2',
        to: '5511912345678',
        type: 'revoke',
        revoke: { original_message_id: 'wamid.NEWS' },
      },
    ])

    // With the attendant off the customer's messages aren't kept, nor the phone's.
    account.attendantEnabled = false
    await account.save()
    await phoneSends(client, account, [
      { id: 'wamid.OFF', type: 'text', text: { body: 'Oi, tudo bem?' } },
    ])
    assert.isNull(await WhatsAppMessage.findBy('wamid', 'wamid.OFF'))
    const status = await metaTells(client, account, 'wamid.OFF', 'delivered')
    status.assertStatus(200)
  })

  test('from the phone: a greeting between two messages takes nothing over; the store writing first shows first', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const now = Math.floor(Date.now() / 1000)
    await customerSays(client, account, { ...says('oi'), timestamp: String(now) }, { run: false })
    await customerSays(
      client,
      account,
      { ...says('quero pedir'), timestamp: String(now + 2) },
      { run: false }
    )
    // The app's greeting answered the first; it reaches us after the second.
    await phoneSends(client, account, [
      { id: 'wamid.HI', type: 'text', text: { body: 'Olá!' }, timestamp: String(now + 1) },
    ])
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    assert.equal(conversation.state, 'bot')

    // The store writes first to a new contact: shown before the reply it got.
    const fresh = '5511933333333'
    await phoneSends(client, account, [
      {
        id: 'wamid.FIRST',
        to: fresh,
        type: 'text',
        text: { body: 'Seu pedido está pronto!' },
        timestamp: String(now - 30),
      },
    ])
    const reply = webhookBody(account.phoneNumberId, {
      contacts: [{ wa_id: fresh, profile: { name: 'Novo' } }],
      messages: [
        {
          from: fresh,
          id: 'wamid.IN-FRESH',
          timestamp: String(now),
          type: 'text',
          text: { body: 'Obrigado!' },
        },
      ],
    })
    const delivered = await client
      .post('/api/v1/webhooks/whatsapp')
      .header('x-hub-signature-256', reply.signature)
      .json(reply.payload)
    delivered.assertStatus(200)
    const first = await WhatsAppMessage.findByOrFail('wamid', 'wamid.FIRST')
    const answer = await WhatsAppInboundMessage.findByOrFail('wamid', 'wamid.IN-FRESH')
    assert.isBelow(first.createdAt.toMillis(), answer.createdAt.toMillis())
  })

  test('audio: heard with the store’s key and answered like text; without a key, the customer is told', async ({
    client,
    assert,
  }) => {
    const { account } = await setup()
    meta.graph.media.set('media-1', Buffer.from('fake-ogg'))
    const voice = { type: 'audio', audio: { id: 'media-1', voice: true } }

    const deaf = await customerSays(client, account, voice)
    assert.include(deaf[0].text, 'não consigo ouvir áudios')

    class HearingTranscriber extends Transcriber {
      providerFor() {
        return 'openai' as const
      }
      async transcribe(_store: Store, audio: Buffer, vocabulary: string[]) {
        assert.equal(audio.toString(), 'fake-ogg')
        assert.include(vocabulary, 'Pastel de Carne')
        return { text: 'que horas vocês abrem?', model: 'openai:gpt-4o-mini-transcribe' }
      }
    }
    app.container.swap(Transcriber, () => new HearingTranscriber())
    const heard = await customerSays(client, account, voice)
    assert.include(heard[0].text, 'Abertos agora')
    const row = await WhatsAppInboundMessage.query()
      .where('type', 'audio')
      .orderBy('id', 'desc')
      .firstOrFail()
    assert.equal(row.text, 'que horas vocês abrem?')
    assert.equal(await count(WhatsAppBotUsage.query().where('kind', 'transcription')), 1)

    // The phone's audios for the day used up (each one is paid): kept, not heard.
    const conversation = await WhatsAppConversation.findByOrFail('storeId', account.storeId)
    await WhatsAppBotUsage.createMany(
      Array.from({ length: PHONE_DAILY_LIMIT }, () => ({
        storeId: account.storeId,
        conversationId: conversation.id,
        kind: 'transcription' as const,
        model: 'openai:gpt-4o-mini-transcribe',
      }))
    )
    meta.graph.media.set('media-2', Buffer.from('fake-ogg'))
    const limited = await customerSays(client, account, {
      type: 'audio',
      audio: { id: 'media-2', voice: true },
    })
    assert.include(limited[0].text, 'não consigo ouvir mais áudios')
    assert.equal(
      await count(WhatsAppBotUsage.query().where('kind', 'transcription')),
      PHONE_DAILY_LIMIT + 1
    )
  })

  test('media: audios and photos kept for the team, heard while a person has it, served only to the store', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const attendant = await createStaff()
    await linkUser(store, attendant, StoreRole.ATTENDANT)
    const cook = await createStaff()
    await linkUser(store, cook, StoreRole.KITCHEN)
    class HearingTranscriber extends Transcriber {
      providerFor() {
        return 'openai' as const
      }
      async transcribe() {
        return { text: 'é o pedido 12, já saiu?', model: 'openai:gpt-4o-mini-transcribe' }
      }
    }
    app.container.swap(Transcriber, () => new HearingTranscriber())

    // A photo with a caption, to the bot: the caption is read, the photo kept.
    meta.graph.media.set('img-1', Buffer.from('fake-jpeg'))
    meta.graph.mediaTypes.set('img-1', 'image/jpeg')
    const photo = await customerSays(client, account, {
      type: 'image',
      image: { id: 'img-1', caption: 'que horas vocês abrem?' },
    })
    assert.include(photo[0].text, 'Abertos agora')

    // A person takes it; an audio arrives: no answer, but kept and heard for the team.
    await customerSays(client, account, says('quero falar com um atendente'))
    meta.graph.media.set('voice-1', Buffer.from('fake-ogg'))
    const quiet = await customerSays(client, account, {
      type: 'audio',
      audio: { id: 'voice-1', voice: true },
    })
    assert.lengthOf(quiet, 0)
    const audio = await WhatsAppInboundMessage.findByOrFail('mediaId', 'voice-1')
    await runJob(SaveWhatsAppMedia, { storeId: store.id, inboundId: audio.id })

    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    const detail = await client
      .get(`/api/v1/stores/${store.id}/conversations/${conversation.id}`)
      .loginAs(attendant)
    detail.assertStatus(200)
    const messages = detail.body().data.messages as any[]
    const image = messages.find((message) => message.media?.kind === 'image')
    assert.equal(image.text, 'que horas vocês abrem?')
    const voice = messages.find((message) => message.media?.kind === 'audio')
    assert.equal(voice.text, 'é o pedido 12, já saiu?')
    assert.deepInclude(voice.media, { problem: null, transcript: 'done' })
    assert.deepInclude(image.media, { problem: null, transcript: null })
    assert.equal(detail.body().data.lastText, '🎤 é o pedido 12, já saiu?')
    // No sales yet: the contact panel's numbers start at zero.
    assert.deepInclude(detail.body().data.customer, { orders: 0, spent: 0, averageTicket: null })

    const heard = await client.get(`/api/v1/${voice.media.path}`).loginAs(attendant)
    heard.assertStatus(200)
    assert.include(heard.header('content-type'), 'audio/ogg')
    assert.equal(heard.header('x-content-type-options'), 'nosniff')
    assert.equal(heard.header('content-disposition'), 'inline')
    // "Baixar áudio" saves it under a name.
    const saved = await client.get(`/api/v1/${voice.media.path}?download=1`).loginAs(attendant)
    assert.match(
      saved.header('content-disposition') ?? '',
      /^attachment; filename="whatsapp-\d+\.ogg"$/
    )
    const seen = await client.get(`/api/v1/${image.media.path}`).loginAs(attendant)
    seen.assertStatus(200)
    assert.include(seen.header('content-type'), 'image/jpeg')

    // The kitchen and other stores don't see it; another conversation's path is a 404.
    const fromKitchen = await client.get(`/api/v1/${voice.media.path}`).loginAs(cook)
    fromKitchen.assertStatus(403)
    const outsider = await createStaff()
    const elsewhere = await createMenuStore()
    await linkUser(elsewhere.store, outsider, StoreRole.MANAGER)
    const foreignPath = (voice.media.path as string).replace(store.id, elsewhere.store.id)
    const foreign = await client.get(`/api/v1/${foreignPath}`).loginAs(outsider)
    foreign.assertStatus(404)
    const elsewhereInStore = await client
      .get(`/api/v1/stores/${store.id}/conversations/${randomUUID()}/media/${audio.id}`)
      .loginAs(attendant)
    elsewhereInStore.assertStatus(404)

    // Kept 30 days.
    const media = await app.container.make(WhatsAppMediaService)
    // The photo and the audio.
    assert.equal(await media.prune(DateTime.now().plus({ days: 31 })), 2)
  })

  test('a reply that didn’t go says why and is sent again once, only by the store', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const cashier = await createStaff({ name: 'Bia' })
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    const cook = await createStaff()
    await linkUser(store, cook, StoreRole.KITCHEN)
    await customerSays(client, account, says('oi'))
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    const url = `/api/v1/stores/${store.id}/conversations/${conversation.id}`

    meta.graph.failNextSend = new WhatsAppApiError('Message undeliverable', 400, 131026)
    const sent = await client
      .post(`${url}/messages`)
      .header('Idempotency-Key', randomUUID())
      .json({ text: 'Já sai!' })
      .loginAs(cashier)
    assert.equal(sent.body().data.status, 'failed')
    assert.include(sent.body().data.error, 'não entregou')
    const messageId = (sent.body().data.id as string).replace(/^out-/, '')

    const kitchen = await client.post(`${url}/messages/${messageId}/retry`).loginAs(cook)
    kitchen.assertStatus(403)
    const outsider = await createStaff()
    const elsewhere = await createMenuStore()
    await linkUser(elsewhere.store, outsider, StoreRole.MANAGER)
    const foreign = await client
      .post(
        `/api/v1/stores/${elsewhere.store.id}/conversations/${conversation.id}/messages/${messageId}/retry`
      )
      .loginAs(outsider)
    foreign.assertStatus(404)
    const unknown = await client.post(`${url}/messages/${randomUUID()}/retry`).loginAs(cashier)
    unknown.assertStatus(404)

    const before = meta.graph.sent.length
    const again = await client.post(`${url}/messages/${messageId}/retry`).loginAs(cashier)
    again.assertStatus(200)
    assert.equal(again.body().data.status, 'sent')
    assert.isNull(again.body().data.error)
    // Asked twice (a double tap, a retried request): sent once.
    const twice = await client.post(`${url}/messages/${messageId}/retry`).loginAs(cashier)
    twice.assertStatus(200)
    assert.equal(meta.graph.sent.length, before + 1)

    // One that failed over 24 hours ago would arrive out of context: not sent again.
    meta.graph.failNextSend = new WhatsAppApiError('Message undeliverable', 400, 131026)
    const late = await client
      .post(`${url}/messages`)
      .header('Idempotency-Key', randomUUID())
      .json({ text: 'Ainda quer?' })
      .loginAs(cashier)
    const lateId = (late.body().data.id as string).replace(/^out-/, '')
    await WhatsAppMessage.query()
      .where('id', lateId)
      .update({ createdAt: DateTime.now().minus({ hours: 25 }).toJSDate() })
    const old = await client.post(`${url}/messages/${lateId}/retry`).loginAs(cashier)
    old.assertStatus(409)
    assert.equal(old.body().code, 'E_RETRY_TOO_OLD')
  })

  test('a person sends a photo or a document: uploaded, sent once, kept for the panel, only by the store', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const cashier = await createStaff({ name: 'Bia' })
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    const cook = await createStaff()
    await linkUser(store, cook, StoreRole.KITCHEN)
    await customerSays(client, account, says('tem cardápio em pdf?'))
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    const url = `/api/v1/stores/${store.id}/conversations/${conversation.id}`
    const pdf = Buffer.from('%PDF-1.4 cardápio')

    const key = randomUUID()
    const sent = await client
      .post(`${url}/attachments`)
      .header('Idempotency-Key', key)
      .file('file', pdf, { filename: 'Cardápio de Natal.pdf' })
      .field('caption', 'Segue o cardápio')
      .loginAs(cashier)
    sent.assertStatus(200)
    const message = sent.body().data
    assert.equal(message.status, 'sent')
    assert.equal(message.text, 'Segue o cardápio')
    assert.equal(message.media.kind, 'document')
    assert.equal(message.media.name, 'Cardápio de Natal.pdf')
    const last = meta.graph.sent.at(-1)!
    assert.equal(last.body.type, 'document')
    assert.deepEqual(last.body.document, {
      id: `uploaded-${meta.graph.uploads.length}`,
      caption: 'Segue o cardápio',
      filename: 'Cardápio de Natal.pdf',
    })
    assert.equal(meta.graph.uploads.at(-1)!.mimeType, 'application/pdf')
    await conversation.refresh()
    assert.equal(conversation.state, 'human')
    assert.equal(conversation.lastText, 'Segue o cardápio')

    // Read back by the store, as a download with its name.
    const file = await client.get(`/api/v1/${message.media.path}`).loginAs(cashier)
    file.assertStatus(200)
    assert.equal(file.header('content-type'), 'application/octet-stream')
    assert.include(file.header('content-disposition'), 'attachment')
    const detail = await client.get(url).loginAs(cashier)
    assert.equal(detail.body().data.messages.at(-1).media.path, message.media.path)

    // The same key again (a lost answer): the same message, nothing uploaded or sent again.
    const uploads = meta.graph.uploads.length
    const sends = meta.graph.sent.length
    const repeated = await client
      .post(`${url}/attachments`)
      .header('Idempotency-Key', key)
      .file('file', pdf, { filename: 'Cardápio de Natal.pdf' })
      .loginAs(cashier)
    assert.equal(repeated.body().data.id, message.id)
    assert.equal(meta.graph.uploads.length, uploads)
    assert.equal(meta.graph.sent.length, sends)

    // A photo goes as a photo and is served inline.
    const photo = await client
      .post(`${url}/attachments`)
      .header('Idempotency-Key', randomUUID())
      .file('file', Buffer.from('fake-jpeg'), { filename: 'pastel.JPG' })
      .loginAs(cashier)
    photo.assertStatus(200)
    assert.equal(photo.body().data.media.kind, 'image')
    assert.equal(meta.graph.sent.at(-1)!.body.type, 'image')
    const inline = await client.get(`/api/v1/${photo.body().data.media.path}`).loginAs(cashier)
    assert.equal(inline.header('content-type'), 'image/jpeg')

    // What can't go: another type, the kitchen, another store.
    const script = await client
      .post(`${url}/attachments`)
      .file('file', Buffer.from('<svg/>'), { filename: 'x.svg' })
      .loginAs(cashier)
    script.assertStatus(422)
    const kitchen = await client
      .post(`${url}/attachments`)
      .file('file', pdf, { filename: 'a.pdf' })
      .loginAs(cook)
    kitchen.assertStatus(403)
    const outsider = await createStaff()
    const elsewhere = await createMenuStore()
    await linkUser(elsewhere.store, outsider, StoreRole.MANAGER)
    const foreignPost = await client
      .post(`/api/v1/stores/${elsewhere.store.id}/conversations/${conversation.id}/attachments`)
      .file('file', pdf, { filename: 'a.pdf' })
      .loginAs(outsider)
    foreignPost.assertStatus(404)
    const foreignRead = await client
      .get(
        `/api/v1/stores/${elsewhere.store.id}/conversations/${conversation.id}/attachments/${message.id.replace(/^out-/, '')}`
      )
      .loginAs(outsider)
    foreignRead.assertStatus(404)
    const kitchenRead = await client.get(`/api/v1/${message.media.path}`).loginAs(cook)
    kitchenRead.assertStatus(403)
  })

  test('media: a photo whose turn a person took over is still kept, and a job that gives up says so', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const attendant = await createStaff()
    await linkUser(store, attendant, StoreRole.ATTENDANT)
    meta.graph.media.set('img-2', Buffer.from('fake-jpeg'))
    await customerSays(client, account, { type: 'image', image: { id: 'img-2' } }, { run: false })
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    const paused = await client
      .post(`/api/v1/stores/${store.id}/conversations/${conversation.id}/pause`)
      .loginAs(attendant)
    paused.assertStatus(200)

    // The turn finds a person there: no answer, and the photo goes to the job.
    const queue = fakeQueue()
    await runJob(RunAttendantTurn, { storeId: store.id, conversationId: conversation.id })
    const photo = await WhatsAppInboundMessage.findByOrFail('mediaId', 'img-2')
    queue.assertPushed('SaveWhatsAppMedia', { payload: { storeId: store.id, inboundId: photo.id } })

    // Meta never hands it over: the panel stops waiting.
    await failJob(
      SaveWhatsAppMedia,
      { storeId: store.id, inboundId: photo.id },
      new Error('Meta is down')
    )
    const detail = await client
      .get(`/api/v1/stores/${store.id}/conversations/${conversation.id}`)
      .loginAs(attendant)
    const image = (detail.body().data.messages as any[]).find(
      (message) => message.media?.kind === 'image'
    )
    assert.deepEqual(image.media, {
      kind: 'image',
      name: null,
      path: null,
      problem: 'failed',
      transcript: null,
    })
  })

  test('Pipo reads the conversation for the team: summary, next step and replies, kept until someone writes', async ({
    client,
    assert,
  }) => {
    const { store, account } = await setup()
    const { turns } = testModel()
    const attendant = await createStaff()
    await linkUser(store, attendant, StoreRole.ATTENDANT)
    const cook = await createStaff()
    await linkUser(store, cook, StoreRole.KITCHEN)
    await customerSays(client, account, says('oi, meu pedido 12 já saiu?'))
    const conversation = await WhatsAppConversation.findByOrFail('storeId', store.id)
    const url = `/api/v1/stores/${store.id}/conversations/${conversation.id}/copilot`

    turns.push(
      say.text(
        JSON.stringify({
          resumo: 'Quer saber se o pedido 12 já saiu.',
          proximoPasso: 'Conferir o pedido 12 no quadro',
          respostas: ['Vou conferir agora!', 'Vou conferir agora!', '"Já está pronto, pode vir."'],
        })
      )
    )
    const first = await client.post(url).json({}).loginAs(attendant)
    first.assertStatus(200)
    const read = first.body().data
    assert.equal(read.summary, 'Quer saber se o pedido 12 já saiu.')
    assert.equal(read.nextStep, 'Conferir o pedido 12 no quadro')
    assert.deepEqual(read.replies, ['Vou conferir agora!', 'Já está pronto, pode vir.'])
    assert.isFalse(read.cached)
    assert.equal(read.model, 'Test')
    assert.equal(await count(AssistantUsage.query().where('question', true)), 1)

    // Nothing new: the same reading, for free.
    const again = await client.post(url).json({}).loginAs(attendant)
    assert.isTrue(again.body().data.cached)
    assert.equal(again.body().data.key, read.key)
    assert.equal(await count(AssistantUsage.query()), 1)
    // Asked anew, and the model answers nothing usable: a 424 (not retried by itself).
    const failed = await client.post(url).json({ refresh: true }).loginAs(attendant)
    failed.assertStatus(424)
    assert.equal(failed.body().code, 'E_COPILOT_FAILED')

    // The kitchen doesn't; other stores don't see it.
    const fromKitchen = await client.post(url).json({}).loginAs(cook)
    fromKitchen.assertStatus(403)
    const outsider = await createStaff()
    const elsewhere = await createMenuStore()
    await linkUser(elsewhere.store, outsider, StoreRole.MANAGER)
    const foreign = await client
      .post(`/api/v1/stores/${elsewhere.store.id}/conversations/${conversation.id}/copilot`)
      .json({})
      .loginAs(outsider)
    foreign.assertStatus(404)
    const detail = await client
      .get(`/api/v1/stores/${store.id}/conversations/${conversation.id}`)
      .loginAs(attendant)
    assert.isTrue(detail.body().data.copilot)
    assert.equal(detail.body().data.copilotKey, read.key)

    // Edited after the reading: the panel offers to read it again.
    const message = await WhatsAppInboundMessage.findByOrFail('storeId', store.id)
    await customerSays(client, account, edits(message.wamid, 'oi, meu pedido 13 já saiu?'))
    const changed = await client
      .get(`/api/v1/stores/${store.id}/conversations/${conversation.id}`)
      .loginAs(attendant)
    assert.notEqual(changed.body().data.copilotKey, read.key)
  })

  test('settings: managers switch it on, choose a model of the store, and read its usage', async ({
    client,
    assert,
  }) => {
    const { store } = await setup({ attendantEnabled: false })
    testModel()
    const manager = await createStaff()
    await linkUser(store, manager, StoreRole.MANAGER)
    const cashier = await createStaff()
    await linkUser(store, cashier, StoreRole.ATTENDANT)
    const url = `/api/v1/stores/${store.id}/whatsapp/settings`

    const on = await client
      .put(url)
      .json({ attendantEnabled: true, attendantAi: true })
      .loginAs(manager)
    on.assertStatus(200)
    assert.deepEqual(on.body().data.account.attendant, { enabled: true, ai: true, model: null })

    const unknown = await client.put(url).json({ attendantModel: 'openai:nope' }).loginAs(manager)
    unknown.assertStatus(422)
    assert.equal(unknown.body().code, 'E_ASSISTANT_MODEL')

    const byCashier = await client.put(url).json({ attendantEnabled: false }).loginAs(cashier)
    byCashier.assertStatus(403)

    const status = await client
      .get(`/api/v1/stores/${store.id}/whatsapp/attendant`)
      .loginAs(manager)
    status.assertStatus(200)
    assert.equal(status.body().data.today.turns, 0)
    assert.isNumber(status.body().data.dailyLimit)
  })
})
