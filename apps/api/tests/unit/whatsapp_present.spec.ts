import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import WhatsAppAccount from '#models/whatsapp_account'
import { MessageStatus } from '#models/whatsapp_message'
import { statusesBefore } from '#repositories/whatsapp_message_repository'
import {
  appSyncState,
  followLink,
  presentConnection,
  publicFeatures,
  templateState,
} from '#whatsapp/present'
import { NOTICES } from '#whatsapp/notices'
import { TEMPLATES } from '#whatsapp/templates'

function account(fields: Partial<WhatsAppAccount> = {}) {
  const approved = Object.fromEntries(
    [TEMPLATES.LOGIN_CODE].map((name) => [
      name,
      { id: `tpl-${name}`, status: 'APPROVED', category: 'UTILITY', reason: null },
    ])
  )
  return Object.assign(new WhatsAppAccount(), {
    displayPhoneNumber: '+55 11 3333-4444',
    verifiedName: 'JJ Pastéis',
    wabaId: 'waba',
    coexistence: false,
    appSync: null,
    appOnboardedAt: null,
    notifyOrders: true,
    customerLogin: true,
    brokenAt: null,
    lastError: null,
    paymentIssueAt: null,
    notices: {},
    templates: approved,
    templatesCheckedAt: DateTime.now(),
    createdAt: DateTime.now(),
    ...fields,
  })
}

const config = {
  enabled: true,
  appId: 'app',
  configId: 'config',
  graphVersion: 'v23.0',
  fake: false,
} as Parameters<typeof presentConnection>[1]

test.group('WhatsApp: what the panel and the menu show', () => {
  test('the menu offers the code only when approved; the tracking page the follow link when a notice goes', ({
    assert,
  }) => {
    assert.deepEqual(publicFeatures(null), { login: null })
    assert.deepEqual(publicFeatures(account({ brokenAt: DateTime.now() })), { login: null })
    assert.deepEqual(publicFeatures(account()), { login: { message: true, code: true } })
    const pending = account()
    pending.templates = Object.fromEntries(
      Object.entries(pending.templates!).map(([name, state]) => [
        name,
        { ...state, status: 'PENDING' },
      ])
    )
    assert.deepEqual(publicFeatures(pending), { login: { message: true, code: false } })
    assert.isNull(publicFeatures(account({ customerLogin: false })).login)

    // The store's chat with the message written: no template needed.
    assert.equal(
      followLink(account({ templates: {} })),
      'https://wa.me/551133334444?text=Quero%20acompanhar%20meu%20pedido'
    )
    assert.isNull(followLink(null))
    assert.isNull(followLink(account({ brokenAt: DateTime.now() })))
    assert.isNull(followLink(account({ notifyOrders: false })))
    const off = Object.fromEntries(NOTICES.map((notice) => [notice.kind, false]))
    assert.isNull(followLink(account({ notices: off })))
  })

  test('a template not read from Meta yet is being submitted; read and absent is missing', ({
    assert,
  }) => {
    const fresh = account({ templates: {}, templatesCheckedAt: null })
    assert.equal(templateState(fresh, TEMPLATES.LOGIN_CODE, 'Código').status, 'SUBMITTING')
    const read = account({ templates: {} })
    assert.equal(templateState(read, TEMPLATES.LOGIN_CODE, 'Código').status, 'MISSING')
    assert.deepInclude(templateState(account(), TEMPLATES.LOGIN_CODE, 'Código'), {
      status: 'APPROVED',
      label: 'Código',
    })
  })

  test('the app sync: pending, done, or failed with the first reason', ({ assert }) => {
    const at = DateTime.now().toISO()!
    assert.deepEqual(appSyncState(account()), {
      contacts: 'pending',
      history: 'pending',
      error: null,
    })
    assert.deepEqual(
      appSyncState(
        account({
          appSync: {
            contacts: { requestId: '1', error: null, at },
            history: { requestId: null, error: 'Prazo', at },
          },
        })
      ),
      { contacts: 'done', history: 'failed', error: 'Prazo' }
    )
  })

  test('the connection: never the token; the app sync only for app onboardings', ({ assert }) => {
    assert.deepEqual(presentConnection(null, { ...config, enabled: false }), {
      available: false,
      signup: null,
      account: null,
    })
    const shown = presentConnection(account({ accessToken: 'secret' }), config)
    assert.notInclude(JSON.stringify(shown), 'secret')
    assert.isNull(shown.account!.appSync)
    assert.lengthOf(shown.account!.notices, NOTICES.length)
    assert.deepEqual(shown.account!.attendant, { enabled: false, ai: false, model: null })

    const app = presentConnection(
      account({ coexistence: true, appOnboardedAt: DateTime.now() }),
      config
    )
    assert.equal(app.account!.appSync!.contacts, 'pending')
  })
})

test.group('WhatsApp: message statuses', () => {
  test('a status is reached only from the ones before it; failed only before delivery', ({
    assert,
  }) => {
    assert.sameMembers(statusesBefore(MessageStatus.READ), [
      MessageStatus.QUEUED,
      MessageStatus.SENT,
      MessageStatus.DELIVERED,
    ])
    assert.sameMembers(statusesBefore(MessageStatus.DELIVERED), [
      MessageStatus.QUEUED,
      MessageStatus.SENT,
    ])
    assert.sameMembers(statusesBefore(MessageStatus.FAILED), [
      MessageStatus.QUEUED,
      MessageStatus.SENT,
    ])
    assert.deepEqual(statusesBefore(MessageStatus.QUEUED), [])
  })
})
