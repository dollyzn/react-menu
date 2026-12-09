import { gzipSync } from 'node:zlib'
import { stat } from 'node:fs/promises'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import { DateTime } from 'luxon'
import {
  countryName,
  deviceKey,
  isUnfamiliarSignIn,
  secureLinkState,
} from '#security/sign_in_device'
import { countryOf, geoIpPath, installGeoIpDatabase, updateGeoIpDatabase } from '#security/geoip'
import GeoIpSource from '#security/geoip_source'

test.group('Sign-in devices', () => {
  test('a device is the browser and the system, without versions', ({ assert }) => {
    assert.equal(
      deviceKey(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
      ),
      'Chrome em Windows'
    )
    assert.equal(
      deviceKey(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
      ),
      'Safari em iOS'
    )
    assert.isNull(deviceKey(null))
    assert.isNull(deviceKey(''))
  })

  test('a "Não foi você?" link works for 7 days, and once used answers the same', ({ assert }) => {
    const sentAt = new Date('2026-12-01T12:00:00Z')
    const day = 24 * 60 * 60 * 1000
    assert.equal(secureLinkState(null), 'invalid')
    assert.equal(
      secureLinkState({ createdAt: sentAt, securedAt: null }, new Date(sentAt.getTime() + 7 * day)),
      'secure'
    )
    assert.equal(
      secureLinkState(
        { createdAt: sentAt, securedAt: null },
        new Date(sentAt.getTime() + 7 * day + 1)
      ),
      'invalid'
    )
    // Used in time: clicking again later still answers success.
    assert.equal(
      secureLinkState(
        { createdAt: sentAt, securedAt: sentAt },
        new Date(sentAt.getTime() + 30 * day)
      ),
      'done'
    )
  })

  test('only an account that signed in before hears about a device it did not use', ({
    assert,
  }) => {
    const known = ['Chrome em Windows', 'Safari em iOS']
    assert.isFalse(
      isUnfamiliarSignIn({ device: 'Firefox em Linux', knownDevices: [], signedInBefore: false })
    )
    assert.isFalse(
      isUnfamiliarSignIn({ device: 'Safari em iOS', knownDevices: known, signedInBefore: true })
    )
    assert.isTrue(
      isUnfamiliarSignIn({ device: 'Firefox em Linux', knownDevices: known, signedInBefore: true })
    )
    assert.isTrue(isUnfamiliarSignIn({ device: null, knownDevices: known, signedInBefore: true }))
    assert.isFalse(isUnfamiliarSignIn({ device: null, knownDevices: [null], signedInBefore: true }))
  })

  test('country names in Portuguese', ({ assert }) => {
    assert.equal(countryName('BR'), 'Brasil')
    assert.equal(countryName('US'), 'Estados Unidos')
    assert.isNull(countryName(null))
    assert.isNull(countryName('ZZ'))
    assert.isNull(countryName('brasil'))
  })
})

test.group('GeoIP database', (group) => {
  group.each.teardown(() => app.container.restore(GeoIpSource))

  test('no database: no country, no error', async ({ assert }) => {
    assert.isNull(await countryOf('8.8.8.8'))
    assert.isNull(await countryOf(null))
  })

  test('a download that is not a database leaves the current file alone', async ({ assert }) => {
    await assert.rejects(() => installGeoIpDatabase(gzipSync(Buffer.from('<html>oops</html>'))))
    assert.isNull(await stat(geoIpPath()).catch(() => null))
  })

  test("falls back to last month's file while this month's isn't out", async ({ assert }) => {
    const asked: string[] = []
    class Missing extends GeoIpSource {
      async download(month: DateTime) {
        asked.push(month.toFormat('yyyy-LL'))
        return null
      }
    }
    app.container.swap(GeoIpSource, () => new Missing())
    await assert.rejects(() => updateGeoIpDatabase(DateTime.utc(2026, 1, 1, 3)))
    assert.deepEqual(asked, ['2026-01', '2025-12'])
  })
})
