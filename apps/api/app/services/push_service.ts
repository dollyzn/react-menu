import type { BatchResponse } from 'firebase-admin/messaging'
import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import PushRepository from '#repositories/push_repository'
import FcmClient from '#notifications/fcm_client'

export type PushMessage = {
  title: string
  body: string
  /** In-app path opened when the notification is clicked. */
  url?: string | null
  /** Replaces an earlier notification with the same tag. */
  tag?: string
}

/** FCM error codes meaning the installation is gone and must be forgotten. */
const UNREGISTERED_CODES = new Set([
  'messaging/installation-id-not-registered',
  'messaging/registration-token-not-registered',
])

/** FIDs whose send failed because FCM no longer knows the installation. */
export function unregisteredFids(fids: string[], response: BatchResponse) {
  return response.responses.flatMap((result, index) =>
    !result.success && result.error && UNREGISTERED_CODES.has(result.error.code)
      ? [fids[index]]
      : []
  )
}

/**
 * Web push through Firebase Cloud Messaging (free tier), addressed by
 * Firebase Installation ID. Disabled (no-op) unless FIREBASE_* env vars are set.
 */
@inject()
export default class PushService {
  constructor(
    private fcm: FcmClient,
    private registrations: PushRepository
  ) {}

  get isEnabled() {
    return this.fcm.isConfigured
  }

  /** This browser gets the person's push (an installation moves to the last account that registers it). */
  async register(userId: string, fid: string) {
    await this.registrations.registerForUser(userId, fid)
  }

  async unregister(userId: string, fid: string) {
    await this.registrations.unregisterForUser(userId, fid)
  }

  async isRegistered(userId: string, fid: string) {
    return await this.registrations.isRegisteredForUser(userId, fid)
  }

  async sendToUser(userId: string, message: PushMessage) {
    if (!this.isEnabled) return
    const fids = await this.registrations.fidsOfUser(userId)
    if (fids.length === 0) return
    const { gone } = await this.send(fids, message, { userId })
    await this.registrations.forgetFids(gone)
  }

  /**
   * A customer's browser asks to be told when the order is ready (the order
   * found by its public token). Repeating it is harmless.
   */
  async subscribeToOrder(orderId: string, fid: string) {
    await this.registrations.subscribeToOrder(orderId, fid)
  }

  async unsubscribeFromOrder(orderId: string, fid: string) {
    await this.registrations.unsubscribeFromOrder(orderId, fid)
  }

  async hasOrderSubscriptions(orderId: string) {
    const fids = await this.registrations.fidsOfOrder(orderId)
    return fids.length > 0
  }

  /** The order is over (delivered, cancelled): nothing more to tell these browsers. */
  async forgetOrder(orderId: string) {
    await this.registrations.forgetOrderFids(orderId)
  }

  /** A customer's browsers waiting for news of their order (no account). */
  async sendToOrder(orderId: string, message: PushMessage) {
    if (!this.isEnabled) return
    const fids = await this.registrations.fidsOfOrder(orderId)
    if (fids.length === 0) return

    const { gone, delivered } = await this.send(fids, message, { orderId })
    // Nothing got through, and not because the browsers are gone: throw so the
    // job retries (it is the customer's one notice).
    if (delivered === 0 && gone.length < fids.length) {
      throw new Error('FCM delivered the order notice to no installation')
    }
    if (gone.length > 0) await this.registrations.forgetOrderFids(orderId, gone)
  }
  /** Sends to the installations; answers the ones FCM no longer knows and how many got it. */
  private async send(fids: string[], message: PushMessage, context: Record<string, string>) {
    // Data-only message: public/sw.js renders it, so the app controls the
    // notification and skips it while a tab is focused (the page shows it).
    const response = await this.fcm.send(fids, {
      title: message.title,
      body: message.body,
      url: message.url ?? '',
      tag: message.tag ?? '',
    })

    const gone = unregisteredFids(fids, response)
    if (response.failureCount > gone.length) {
      logger.warn(
        { ...context, failures: response.failureCount - gone.length },
        'FCM delivery failed for some installations'
      )
    }
    return { gone, delivered: response.successCount }
  }
}
