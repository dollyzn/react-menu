import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { gunzipSync } from 'node:zlib'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import { Reader, type CountryResponse } from 'maxmind'
import env from '#start/env'
import GeoIpSource from '#security/geoip_source'

/**
 * The country of an IP, for the security e-mails ("Brasil"), read from a
 * local copy of DB-IP's free country database (CC BY 4.0, ADR 0028): no IP
 * leaves the server. The `UpdateGeoIpDatabase` job downloads it every month;
 * without the file every lookup is null and the e-mails leave the country out.
 */
export const geoIpPath = () =>
  env.get('GEOIP_DATABASE_PATH') || app.makePath('geoip', 'dbip-country-lite.mmdb')

let loaded: { mtimeMs: number; reader: Reader<CountryResponse> } | null = null

/** The database, read again when the job replaced the file (the API and the worker share it). */
async function reader() {
  const path = geoIpPath()
  const info = await stat(path).catch(() => null)
  if (!info) {
    loaded = null
    return null
  }
  if (loaded?.mtimeMs !== info.mtimeMs) {
    loaded = { mtimeMs: info.mtimeMs, reader: new Reader<CountryResponse>(await readFile(path)) }
  }
  return loaded.reader
}

/** "BR" for a Brazilian IP; null for local and unknown addresses, or without the database. */
export async function countryOf(ip: string | null | undefined): Promise<string | null> {
  if (!ip) return null
  try {
    const address = ip.startsWith('::ffff:') ? ip.slice(7) : ip
    const database = await reader()
    return database?.get(address)?.country?.iso_code ?? null
  } catch (error) {
    logger.warn({ err: error }, 'GeoIP lookup failed')
    return null
  }
}

export async function geoIpInstalled() {
  return Boolean(await stat(geoIpPath()).catch(() => null))
}

/**
 * Checks a downloaded database (gzipped .mmdb) and puts it in place with a
 * rename, so a lookup never reads half a file. A download that isn't one
 * leaves the current file alone.
 */
export async function installGeoIpDatabase(gzipped: Buffer) {
  const data = gunzipSync(gzipped)
  const candidate = new Reader<CountryResponse>(data)
  if (!candidate.get('8.8.8.8')?.country?.iso_code) {
    throw new Error('The GeoIP database has no country for 8.8.8.8')
  }
  const path = geoIpPath()
  await mkdir(dirname(path), { recursive: true })
  const partial = `${path}.${process.pid}.partial`
  await writeFile(partial, data)
  await rename(partial, path)
}

/**
 * Downloads and installs this month's database, or last month's while this
 * one isn't published yet. Returns the month installed ("2026-12").
 */
export async function updateGeoIpDatabase(now: DateTime = DateTime.utc()) {
  const source = await app.container.make(GeoIpSource)
  const thisMonth = now.startOf('month')
  for (const month of [thisMonth, thisMonth.minus({ months: 1 })]) {
    // Any failure on this month's file (not published yet, a broken
    // download) falls back to last month's.
    const file = await source.download(month).catch((error) => {
      if (month !== thisMonth) throw error
      logger.warn({ err: error, month: month.toFormat('yyyy-LL') }, 'GeoIP download failed')
      return null
    })
    if (file) {
      try {
        await installGeoIpDatabase(file)
      } catch (error) {
        if (month !== thisMonth) throw error
        logger.warn({ err: error }, 'GeoIP database refused, trying last month')
        continue
      }
      return month.toFormat('yyyy-LL')
    }
  }
  throw new Error('DB-IP has no country database for this month or the last')
}
