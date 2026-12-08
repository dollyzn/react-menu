import type { DateTime } from 'luxon'

/**
 * Where the GeoIP database comes from: DB-IP's "IP to Country Lite", one file
 * a month, free under CC BY 4.0 (https://db-ip.com/db/lite.php). Tests swap
 * this class, so they never download it.
 */
export default class GeoIpSource {
  /** The gzipped .mmdb of `month`, or null when DB-IP hasn't published it. */
  async download(month: DateTime): Promise<Buffer | null> {
    const url = `https://download.db-ip.com/free/dbip-country-lite-${month.toFormat('yyyy-LL')}.mmdb.gz`
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`DB-IP answered ${response.status} for ${url}`)
    return Buffer.from(await response.arrayBuffer())
  }
}
