import { DateTime } from 'luxon'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import type { EmailBlock } from '#mails/layout'
import { countryName } from '#security/sign_in_device'

/** Where and when a sign-in (or an attempt) came from, as the security e-mails show it. */
export type SignInPlace = {
  /** "Chrome em Windows". */
  device: string | null
  ip: string | null
  /** ISO code from the GeoIP database ("BR"). */
  country: string | null
  at: Date
}

/** The rows of the "details" block: device, country, IP and time (Brasília). */
export function placeDetails(place: SignInPlace): EmailBlock {
  const when = DateTime.fromJSDate(place.at)
    .setZone(BUSINESS_TIMEZONE)
    .toFormat("dd/LL/yyyy 'às' HH:mm")
  const country = countryName(place.country)
  return {
    type: 'details',
    rows: [
      ['Aparelho', place.device ?? 'Desconhecido'],
      ...(country ? [['País', country] as [string, string]] : []),
      ...(place.ip ? [['IP', place.ip] as [string, string]] : []),
      ['Quando', when],
    ],
  }
}

/**
 * DB-IP's CC BY 4.0 asks for credit wherever its data shows. Non-breaking
 * hyphens (U+2011): the name never splits across two lines.
 */
export function geoCredit(place: SignInPlace) {
  return countryName(place.country)
    ? ' País estimado pelo IP com dados da DB\u2011IP (db\u2011ip.com).'
    : ''
}
