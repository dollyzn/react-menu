import { test } from '@japa/runner'

/** Nests `levels` objects: `{ a: { a: … } }`. */
function nested(levels: number) {
  let value: Record<string, unknown> = {}
  for (let i = 1; i < levels; i++) value = { a: value }
  return value
}

/**
 * Public routes take JSON from anyone: config/bodyparser.ts caps how deep it
 * nests (`json.maxDepth`) before any controller runs.
 */
test.group('Request body', () => {
  test('a JSON body nested too deep is refused', async ({ client }) => {
    const response = await client
      .post('/api/v1/public/menu/no-such-store/orders')
      .json({ items: nested(40) })

    response.assertStatus(400)
    response.assertBodyContains({ success: false, error: 'Requisição inválida.' })
  })

  test('a body within the limit reaches the route', async ({ client, assert }) => {
    const response = await client
      .post('/api/v1/public/menu/no-such-store/orders')
      .json({ items: nested(10) })

    assert.notEqual(response.status(), 400)
  })
})
