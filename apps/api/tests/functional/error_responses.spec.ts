import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import PublicMenuService from '#services/public_menu_service'

/**
 * A failure of ours answers a plain message plus the ids that find it in the
 * logs (and the trace), so a customer's screenshot is enough to look it up.
 */
test.group('Error responses', (group) => {
  group.each.teardown(() => app.container.restore(PublicMenuService))

  test('a 500 carries the request id, never the error itself', async ({ client, assert }) => {
    class Broken extends PublicMenuService {
      async listStores(): Promise<never> {
        throw new Error('connection refused: secret details')
      }
    }
    app.container.swap(PublicMenuService, () => app.container.make(Broken))

    const response = await client.get('/api/v1/public/stores')

    response.assertStatus(500)
    response.assertBodyContains({ success: false, code: 'INTERNAL_SERVER_ERROR' })
    assert.equal(response.body().requestId, response.header('x-request-id'))
    assert.notInclude(response.text(), 'secret details')
  })
})
