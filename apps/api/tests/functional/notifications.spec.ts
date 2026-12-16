import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import { randomUUID } from 'node:crypto'
import StoreStatus from '#enums/store_status'
import Notification from '#models/notification'
import PushRegistration from '#models/push_registration'
import FcmClient from '#notifications/fcm_client'
import SendPushNotification from '#jobs/send_push_notification'
import { fakeQueue, runJob } from '#tests/helpers/queue'
import type { BatchResponse } from 'firebase-admin/messaging'
import NotificationService from '#services/notification_service'
import { createStore, createUser, linkUser } from '#tests/helpers/fixtures'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import StoreRole from '#enums/store_role'
import { UserStatusEnum } from '#enums/user_status'
import PruneNotifications, { NOTIFICATION_RETENTION_DAYS } from '#jobs/prune_notifications'
import { openStream } from '#tests/helpers/transmit'
import { emptyDatabase } from '#tests/helpers/database'

async function announce(userIds: string[]) {
  const service = await app.container.make(NotificationService)
  return await service.notify(
    'system.announcement',
    { title: 'Manutenção', body: 'Sistema indisponível às 3h.' },
    { userIds }
  )
}

test.group('Notifications', (group) => {
  group.each.setup(() => emptyDatabase)

  test('notify renders the template and stores one row per recipient', async ({ assert }) => {
    const [a, b] = [await createUser(), await createUser()]

    const notifications = await announce([a.id, b.id, a.id])

    assert.lengthOf(notifications, 2)
    assert.equal(notifications[0].category, 'system')
    assert.equal(notifications[0].title, 'Manutenção')
  })

  test('users only see and change their own notifications', async ({ client, assert }) => {
    const [owner, other] = [await createUser(), await createUser()]
    const [notification] = await announce([owner.id])

    const ownerList = await client.get('/api/v1/notifications').loginAs(owner)
    const otherList = await client.get('/api/v1/notifications').loginAs(other)
    const otherRead = await client
      .patch(`/api/v1/notifications/${notification.id}/read`)
      .loginAs(other)
    const otherDelete = await client
      .delete(`/api/v1/notifications/${notification.id}`)
      .loginAs(other)

    ownerList.assertStatus(200)
    ownerList.assertBodyContains({ meta: { unreadCount: 1, total: 1 } })
    otherList.assertBodyContains({ data: [], meta: { unreadCount: 0 } })
    otherRead.assertStatus(404)
    otherDelete.assertStatus(404)
    assert.isNotNull(await Notification.find(notification.id))
  })

  test('mark as read, read all and clear', async ({ client, assert }) => {
    const user = await createUser()
    const [first] = await announce([user.id])
    await announce([user.id])

    const read = await client.patch(`/api/v1/notifications/${first.id}/read`).loginAs(user)
    read.assertStatus(200)
    assert.isNotNull(read.body().data.readAt)

    await client.post('/api/v1/notifications/read-all').loginAs(user)
    const afterReadAll = await client.get('/api/v1/notifications?unread=true').loginAs(user)
    afterReadAll.assertBodyContains({ data: [], meta: { unreadCount: 0 } })

    await client.delete('/api/v1/notifications').loginAs(user)
    assert.lengthOf(await Notification.query().where('userId', user.id), 0)
  })

  test('store status change notifies the other store members', async ({ client, assert }) => {
    const actor = await createUser({ name: 'Ana' })
    const colleague = await createUser()
    const outsider = await createUser()
    const store = await createStore([actor, colleague])

    await client
      .patch(`/api/v1/stores/${store.id}/status`)
      .json({ status: StoreStatus.OPEN })
      .loginAs(actor)

    const received = await Notification.query().where('userId', colleague.id)
    assert.lengthOf(received, 1)
    assert.equal(received[0].type, 'store.status_changed')
    assert.equal(received[0].body, 'Ana alterou o status da loja para aberta.')
    assert.lengthOf(await Notification.query().where('userId', actor.id), 0)
    assert.lengthOf(await Notification.query().where('userId', outsider.id), 0)
  })

  test('only the owner can subscribe to their notifications channel', async ({
    client,
    cleanup,
  }) => {
    const [owner, other] = [await createUser(), await createUser()]
    const channel = `users/${owner.id}/notifications`

    const allowed = await client
      .post('/__transmit/subscribe')
      .json({ uid: openStream(cleanup), channel })
      .loginAs(owner)
    const denied = await client
      .post('/__transmit/subscribe')
      .json({ uid: openStream(cleanup), channel })
      .loginAs(other)

    allowed.assertStatus(204)
    denied.assertStatus(400)
  })
})

test.group('Push registrations (FCM)', (group) => {
  group.each.setup(() => emptyDatabase)

  const fid = () => `fid_${randomUUID().replaceAll('-', '')}`

  test('register, check and unregister an installation', async ({ client }) => {
    const user = await createUser()
    const installation = fid()

    const registered = await client
      .post('/api/v1/notifications/push/register')
      .json({ fid: installation })
      .loginAs(user)
    const check = await client
      .post('/api/v1/notifications/push/check')
      .json({ fid: installation })
      .loginAs(user)
    await client
      .post('/api/v1/notifications/push/unregister')
      .json({ fid: installation })
      .loginAs(user)
    const checkAfter = await client
      .post('/api/v1/notifications/push/check')
      .json({ fid: installation })
      .loginAs(user)

    registered.assertStatus(200)
    check.assertBodyContains({ data: { registered: true } })
    checkAfter.assertBodyContains({ data: { registered: false } })
  })

  test('an installation moves to the user who registered it last', async ({ client, assert }) => {
    const [first, second] = [await createUser(), await createUser()]
    const installation = fid()

    await client
      .post('/api/v1/notifications/push/register')
      .json({ fid: installation })
      .loginAs(first)
    await client
      .post('/api/v1/notifications/push/register')
      .json({ fid: installation })
      .loginAs(second)

    const rows = await PushRegistration.query().where('fid', installation)
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].userId, second.id)
  })

  test('the same installation registered twice at once is one row, no error', async ({
    client,
    assert,
  }) => {
    const user = await createUser()
    const installation = fid()
    const register = () =>
      client.post('/api/v1/notifications/push/register').json({ fid: installation }).loginAs(user)

    // The panel's call and Firebase's onRegistered arrive together.
    const [first, second] = await Promise.all([register(), register()])

    first.assertStatus(200)
    second.assertStatus(200)
    const rows = await PushRegistration.query().where('fid', installation)
    assert.lengthOf(rows, 1)
  })

  test('rejects malformed installation ids', async ({ client }) => {
    const user = await createUser()

    const response = await client
      .post('/api/v1/notifications/push/register')
      .json({ fid: 'not a fid!' })
      .loginAs(user)

    response.assertStatus(422)
  })
})

/** FCM double: records sends and answers like sendEachForMulticast. */
class FakeFcm extends FcmClient {
  sent: { fids: string[]; data: Record<string, string> }[] = []
  gone = new Set<string>()

  get isConfigured() {
    return true
  }

  async send(fids: string[], data: Record<string, string>) {
    this.sent.push({ fids, data })
    const responses = fids.map((id) =>
      this.gone.has(id)
        ? {
            success: false,
            error: { code: 'messaging/installation-id-not-registered' },
          }
        : { success: true, messageId: `m-${id}` }
    )
    return {
      responses,
      successCount: responses.filter((r) => r.success).length,
      failureCount: responses.filter((r) => !r.success).length,
    } as unknown as BatchResponse
  }
}

test.group('Web push delivery (FCM)', (group) => {
  let fcm: FakeFcm
  group.each.setup(() => {
    fcm = new FakeFcm()
    app.container.swap(FcmClient, () => fcm)
    return () => app.container.restore(FcmClient)
  })
  group.each.setup(() => emptyDatabase)

  test('notifications queue a push; FCM-forgotten installations are pruned', async ({ assert }) => {
    const queue = fakeQueue()
    const user = await createUser()
    await PushRegistration.createMany([
      { userId: user.id, fid: 'fid_alive' },
      { userId: user.id, fid: 'fid_gone' },
    ])
    fcm.gone.add('fid_gone')

    await announce([user.id])
    queue.assertPushed('SendPushNotification')
    const [job] = queue.getPushedJobs()
    await runJob(SendPushNotification, job.job.payload as never)

    assert.lengthOf(fcm.sent, 1)
    assert.sameMembers(fcm.sent[0].fids, ['fid_alive', 'fid_gone'])
    assert.equal(fcm.sent[0].data.title, 'Manutenção')
    const left = await PushRegistration.query().where('userId', user.id)
    assert.deepEqual(
      left.map((row) => row.fid),
      ['fid_alive']
    )
  })
})

test.group('Announcements and retention', (group) => {
  group.each.setup(() => emptyDatabase)

  const url = '/api/v1/admin/announcements'

  test('a super user announces to everyone who works in a store; nobody else may', async ({
    client,
    assert,
  }) => {
    const admin = await createUser({ superUser: true })
    const store = await createStore()
    const [manager, cook, switchedOff, outsider, inactive] = [
      await createUser(),
      await createUser(),
      await createUser(),
      await createUser(),
      await createUser({ status: UserStatusEnum.INACTIVE }),
    ]
    await linkUser(store, manager, StoreRole.MANAGER)
    await linkUser(store, cook, StoreRole.KITCHEN)
    await linkUser(store, switchedOff, StoreRole.ATTENDANT)
    await linkUser(store, inactive, StoreRole.ATTENDANT)
    await db
      .from('store_user')
      .where({ store_id: store.id, user_id: switchedOff.id })
      .update({ disabled_at: new Date() })

    const audience = await client.get(`${url}/audience`).loginAs(admin)
    audience.assertStatus(200)
    // The admin, the manager and the cook.
    assert.deepEqual(audience.body().data, { recipients: 3 })

    const sent = await client
      .post(url)
      .json({ title: 'Novidade', body: 'Agora dá para dividir o pedido.', url: '/app/settings' })
      .loginAs(admin)
    sent.assertStatus(200)
    assert.deepEqual(sent.body().data, { recipients: 3 })
    const reached = await Notification.query().where('type', 'system.announcement')
    assert.sameMembers(
      reached.map((row) => row.userId),
      [admin.id, manager.id, cook.id]
    )
    assert.equal(reached[0].url, '/app/settings')
    assert.notInclude(
      reached.map((row) => row.userId),
      outsider.id
    )

    const refused = await client.post(url).json({ title: 'Oi', body: 'Olá' }).loginAs(manager)
    refused.assertStatus(403)
    const counted = await client.get(`${url}/audience`).loginAs(manager)
    counted.assertStatus(403)
  })

  test('the link stays inside the app; title and text are required', async ({ client }) => {
    const admin = await createUser({ superUser: true })
    for (const link of ['https://example.com', '//example.com', '/\\example.com', 'app/x']) {
      const response = await client
        .post(url)
        .json({ title: 'Novidade', body: 'Texto do aviso', url: link })
        .loginAs(admin)
      response.assertStatus(422)
    }
    const empty = await client.post(url).json({ title: ' ', body: '' }).loginAs(admin)
    empty.assertStatus(422)
  })

  test('notifications older than 90 days are deleted, read or not', async ({ assert }) => {
    const user = await createUser()
    const [old] = await announce([user.id])
    const [recent] = await announce([user.id])
    await Notification.query()
      .where('id', old.id)
      .update({
        createdAt: DateTime.now()
          .minus({ days: NOTIFICATION_RETENTION_DAYS + 1 })
          .toJSDate(),
      })

    await runJob(PruneNotifications, {})

    const left = await Notification.query().where('userId', user.id)
    assert.deepEqual(
      left.map((row) => row.id),
      [recent.id]
    )
  })
})
