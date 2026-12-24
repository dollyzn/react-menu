import { test } from '@japa/runner'
import { createHash } from 'node:crypto'
import { describeLimitKey } from '#helpers/rate_limit'

test.group('describeLimitKey', () => {
  test('keeps the limit and leaves who it is out', ({ assert }) => {
    const cases: [string, string][] = [
      ['global_user_3f2a6c1e-8b1d-4c2a-9a55-0d1b2c3d4e5f', 'global_user'],
      ['global_ip_203.0.113.7', 'global_ip'],
      ['global_ip_::1', 'global_ip'],
      ['login_203.0.113.7_ana@example.com', 'login'],
      ['public_orders_orders_203.0.113.7', 'public_orders_orders'],
      ['two_factor_fail_3f2a6c1e-8b1d-4c2a-9a55-0d1b2c3d4e5f', 'two_factor_fail'],
    ]
    for (const [key, limit] of cases) {
      const described = describeLimitKey(key)
      assert.equal(described.limit, limit, key)
      for (const secret of ['203.0.113', 'ana@', '3f2a6c1e', '::1']) {
        assert.notInclude(JSON.stringify(described), secret, key)
      }
    }
  })

  test('the same client hashes the same; another one differently', ({ assert }) => {
    const one = describeLimitKey('global_ip_203.0.113.7')
    assert.deepEqual(describeLimitKey('global_ip_203.0.113.7'), one)
    assert.notEqual(describeLimitKey('global_ip_203.0.113.8').client, one.client)
    assert.lengthOf(one.client, 12)
    // Keyed: not the plain hash anyone could compute for every IP.
    const plain = createHash('sha256').update('global_ip_203.0.113.7').digest('hex').slice(0, 12)
    assert.notEqual(one.client, plain)
  })

  test('a key without a name still logs', ({ assert }) => {
    assert.equal(describeLimitKey('203.0.113.7').limit, 'unknown')
    assert.equal(describeLimitKey(42).limit, 'unknown')
  })
})
