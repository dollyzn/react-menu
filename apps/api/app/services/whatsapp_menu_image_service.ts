import { createHash } from 'node:crypto'
import { inject } from '@adonisjs/core'
import { MENU_CARDS_MAX } from '#attendant/replies'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import env from '#start/env'
import type Store from '#models/store'
import type WhatsAppAccount from '#models/whatsapp_account'
import WhatsAppClient from '#whatsapp/client'

/** WhatsApp takes pictures up to 5 MB. */
const MAX_BYTES = 5 * 1024 * 1024
/** Within this, the picture uploaded is sent again without rendering it. */
const FRESH_MINUTES = 30
/** Meta keeps an uploaded media 30 days: renewed before that. */
const MEDIA_DAYS = 25

/** A carousel's cards at most: the web fits the menu in them, the rest is on the menu online. */
const MAX_PAGES = MENU_CARDS_MAX

/**
 * The menu's pages as the web renders them (`/<slug>/cardapio.png?pagina=N`,
 * the store's categories, items and prices of now; the first answers how
 * many there are in `X-Menu-Pages`). Swapped in tests.
 */
export class MenuImageSource {
  url(store: Store, page = 1) {
    const base = (env.get('WEB_INTERNAL_URL') || env.get('FRONTEND_URL')).replace(/\/$/, '')
    return `${base}/${encodeURIComponent(store.slug)}/cardapio.png${page > 1 ? `?pagina=${page}` : ''}`
  }

  /**
   * The cover, then the pages that rendered, in order up to the first that
   * didn't (a slow or oversized page never costs the cover; the card's link
   * has the whole menu); `complete` says whether every page came. Throws
   * only when the cover can't be had.
   */
  async pages(store: Store): Promise<{ pages: Buffer[]; complete: boolean }> {
    const first = await this.#page(store, 1)
    const total = Math.min(Math.max(Number(first.total) || 1, 1), MAX_PAGES)
    const rest = await Promise.allSettled(
      Array.from({ length: total - 1 }, (_, index) => this.#page(store, index + 2))
    )
    const pages = [first.bytes]
    for (const page of rest) {
      if (page.status === 'rejected') {
        logger.warn({ err: page.reason, storeId: store.id }, 'WhatsApp: a menu page is missing')
        return { pages, complete: false }
      }
      pages.push(page.value.bytes)
    }
    return { pages, complete: true }
  }

  async #page(store: Store, page: number) {
    const response = await fetch(this.url(store, page), { signal: AbortSignal.timeout(20_000) })
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) {
      await response.body?.cancel()
      throw new Error(`Menu page ${page} answered ${response.status}`)
    }
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > MAX_BYTES) throw new Error(`Menu page ${page} over 5 MB`)
    return { bytes, total: response.headers.get('x-menu-pages') }
  }
}

/**
 * The menu's pages on the store's number (ADR 0030): uploaded to Meta and
 * reused while they are the same (prices, items) and Meta still keeps them.
 * Null when they can't be had: the caller sends the menu's link instead.
 */
@inject()
export default class WhatsAppMenuImageService {
  constructor(
    private client: WhatsAppClient,
    private source: MenuImageSource
  ) {}

  /** The cover (page 1): the welcome's picture. */
  async mediaId(store: Store, account: WhatsAppAccount): Promise<string | null> {
    const pages = await this.pages(store, account)
    return pages?.[0] ?? null
  }

  /** Every page's media id, in order. */
  async pages(store: Store, account: WhatsAppAccount): Promise<string[] | null> {
    const now = DateTime.now()
    const kept = account.menuImagePages?.length
      ? account.menuImagePages
      : account.menuImageMediaId
        ? [account.menuImageMediaId]
        : null
    const uploaded = kept && account.menuImageUploadedAt
    const alive = uploaded && account.menuImageUploadedAt! > now.minus({ days: MEDIA_DAYS })
    if (
      alive &&
      account.menuImageCheckedAt &&
      account.menuImageCheckedAt > now.minus({ minutes: FRESH_MINUTES })
    ) {
      return kept
    }
    try {
      const read = await this.source.pages(store)
      const { complete } = read
      // Never more than a carousel takes.
      const pages = read.pages.slice(0, MAX_PAGES)
      // A page missing for a moment: the whole menu Meta keeps beats a shorter one
      // (checked again next time, as nothing is saved).
      if (!complete && alive) return kept
      const hash = createHash('sha256')
      for (const page of pages) hash.update(page)
      const digest = hash.digest('hex')
      if (!alive || digest !== account.menuImageHash || kept?.length !== pages.length) {
        const ids: string[] = []
        for (const [index, bytes] of pages.entries()) {
          ids.push(
            await this.client.uploadMedia(account.accessToken, account.phoneNumberId, {
              bytes,
              mimeType: 'image/png',
              filename: `cardapio-${store.slug}-${index + 1}.png`,
            })
          )
        }
        account.menuImagePages = ids
        account.menuImageMediaId = ids[0]
        account.menuImageHash = digest
        account.menuImageUploadedAt = now
      }
      // A shorter menu (nothing else to send) is read again at the next ask.
      if (complete) account.menuImageCheckedAt = now
      await account.save()
      return account.menuImagePages
    } catch (error) {
      logger.warn({ err: error, storeId: store.id }, 'WhatsApp: menu pages unavailable')
      // Older pages Meta still keeps beat none.
      return alive ? kept : null
    }
  }
}
