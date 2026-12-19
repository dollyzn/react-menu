import { inject } from '@adonisjs/core'
import mail from '@adonisjs/mail/services/main'
import AppException from '#exceptions/app_exception'
import StoreRole from '#enums/store_role'
import type Store from '#models/store'
import User from '#models/user'
import env from '#start/env'
import StaffInviteNotification from '#mails/staff_invite_notification'
import StoreAccessNotification from '#mails/store_access_notification'
import { storeBrand } from '#mails/layout'
import StoreMemberRepository from '#repositories/store_member_repository'
import NotificationService from '#services/notification_service'
import NotificationPreferenceService from '#services/notification_preference_service'
import PasswordResetService from '#services/password_reset_service'

const INVITE_TTL = { days: 7 }

/**
 * What a person added to a team hears: an invite to create their password
 * (a new account, or one that never accepted an earlier invite), or the
 * notice that they can now open this store.
 */
@inject()
export default class StoreInviteService {
  constructor(
    private passwords: PasswordResetService,
    private notifications: NotificationService,
    private preferences: NotificationPreferenceService,
    private members: StoreMemberRepository
  ) {}

  /** After the person joined the team (the transaction committed). */
  async welcome(user: User, store: Store, role: StoreRole, actor: User) {
    // Without a password the panel's link leads nowhere: the invite sets one
    // (its link replaces an earlier store's, and works for both).
    if (user.invitePending) return await this.invite(user, store, role, actor)

    await this.notifications.notify(
      'store.member_added',
      { storeId: store.id, storeName: store.name, role, addedBy: actor.name ?? actor.email },
      // The e-mail is StoreAccessNotification below (store's look, role),
      // not the generic one: one e-mail, still as the person chose.
      { userIds: [user.id], storeId: store.id, email: false }
    )
    const deliveries = await this.preferences.deliveries([user.id], 'store.member_added', store.id)
    if (!deliveries.get(user.id)?.email) return
    // A partner can't open the store's page: their own area instead.
    const area = role === StoreRole.PARTNER ? '/partner' : ''
    await mail.sendLater(
      new StoreAccessNotification(
        { email: user.email, name: user.name },
        { store: storeBrand(store), role, addedBy: actor.name },
        `${env.get('FRONTEND_URL')}/app/stores/${store.id}${area}`
      )
    )
  }

  /**
   * A new invite link (the previous one stops working) for a member who
   * hasn't set a password or signed in yet.
   */
  async resend(store: Store, userId: string, actor: User) {
    const membership = await this.members.findInStore(store.id, userId)
    if (!membership) throw new AppException('Membro não encontrado nesta loja.', 404)
    if (membership.disabled_at) {
      throw new AppException(
        'O acesso dessa pessoa a esta loja está desativado. Reative antes de reenviar o convite.',
        409,
        'E_ACCESS_DISABLED'
      )
    }
    const user = await User.findOrFail(userId)
    if (!user.invitePending) {
      throw new AppException(
        'Essa pessoa já acessou o painel. Se esqueceu a senha, ela pode usar "Esqueci minha senha".',
        409,
        'E_INVITE_ACCEPTED'
      )
    }
    await this.invite(user, store, membership.role, actor)
    return user
  }

  private async invite(user: User, store: Store, role: StoreRole, actor: User) {
    const url = await this.passwords.issueLink(user, INVITE_TTL, { invite: true })
    await mail.sendLater(
      new StaffInviteNotification(
        { email: user.email, name: user.name },
        { store: storeBrand(store), role, invitedBy: actor.name },
        url
      )
    )
  }
}
