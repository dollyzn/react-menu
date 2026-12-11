import { createHash } from 'node:crypto'
import { inject } from '@adonisjs/core'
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

/**
 * The menu's picture as the web renders it (`/<slug>/cardapio.png`, the
 * store's categories, items and prices of now). Swapped in tests.
 */
export class MenuImageSource {
  url(store: Store) {
    const base = (env.get('WEB_INTERNAL_URL') || env.get('FRONTEND_URL')).replace(/\/$/, '')
    return `${base}/${encodeURIComponent(store.slug)}/cardapio.png`
  }

  async render(store: Store): Promise<Buffer> {
    const response = await fetch(this.url(store), { signal: AbortSignal.timeout(20_000) })
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) {
      await response.body?.cancel()
      throw new Error(`Menu picture answered ${response.status}`)
    }
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > MAX_BYTES) throw new Error('Menu picture over 5 MB')
    return bytes
  }
}

/**
 * The menu's picture on the store's number (ADR 0030): uploaded to Meta and
 * reused while it is the same (prices, items) and Meta still keeps it. Null
 * when it can't be had: the caller sends the menu's link instead.
 */
@inject()
export default class WhatsAppMenuImageService {
  constructor(
    private client: WhatsAppClient,
    private source: MenuImageSource
  ) {}

  async mediaId(store: Store, account: WhatsAppAccount): Promise<string | null> {
    const now = DateTime.now()
    const uploaded = account.menuImageMediaId && account.menuImageUploadedAt
    const alive = uploaded && account.menuImageUploadedAt! > now.minus({ days: MEDIA_DAYS })
    if (
      alive &&
      account.menuImageCheckedAt &&
      account.menuImageCheckedAt > now.minus({ minutes: FRESH_MINUTES })
    ) {
      return account.menuImageMediaId
    }
    try {
      const bytes = await this.source.render(store)
      const hash = createHash('sha256').update(bytes).digest('hex')
      if (!alive || hash !== account.menuImageHash) {
        account.menuImageMediaId = await this.client.uploadMedia(
          account.accessToken,
          account.phoneNumberId,
          { bytes, mimeType: 'image/png', filename: `cardapio-${store.slug}.png` }
        )
        account.menuImageHash = hash
        account.menuImageUploadedAt = now
      }
      account.menuImageCheckedAt = now
      await account.save()
      return account.menuImageMediaId
    } catch (error) {
      logger.warn({ err: error, storeId: store.id }, 'WhatsApp: menu picture unavailable')
      // An older picture Meta still keeps beats none.
      return alive ? account.menuImageMediaId : null
    }
  }
}
