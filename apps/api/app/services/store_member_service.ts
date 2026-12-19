import { randomBytes } from 'node:crypto'
import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AppException from '#exceptions/app_exception'
import StoreRole from '#enums/store_role'
import PartnerMemberRole from '#enums/partner_member_role'
import Store from '#models/store'
import User from '#models/user'
import type { PartnerInput } from '@react-menu/contracts'
import { endSessions, endSessionsIfNoStore } from '#helpers/membership'
import StoreRepository from '#repositories/store_repository'
import StoreMemberRepository from '#repositories/store_member_repository'
import PartnerService from '#services/partner_service'
import StoreInviteService from '#services/store_invite_service'
import { holdsManagement, presentMembers, roleChange, type StoreMember } from '#team/members'

export type { StoreMember } from '#team/members'

/** A partner member's partner: an existing one, or one created with the invite (ADR 0024). */
export type MemberPartnerInput = {
  partnerId?: string
  newPartner?: PartnerInput
  /** Inside the partner: its manager sees the commission (default: attendant). */
  partnerRole?: PartnerMemberRole
}

/**
 * The team of a store (store_user.role). Managers add people by e-mail:
 * existing accounts are linked, new ones get an invite to create their
 * password (`StoreInviteService`). Managers can switch someone's access to
 * the store off and on (their sessions end) and see who is online. A store
 * always keeps at least one active manager: every write takes the store's
 * lock first, so two managers demoting or removing each other one after
 * the other leave one, never none (and never a deadlock).
 */
@inject()
export default class StoreMemberService {
  constructor(
    private members: StoreMemberRepository,
    private stores: StoreRepository,
    private invites: StoreInviteService,
    private partners: PartnerService
  ) {}

  async list(storeId: string): Promise<StoreMember[]> {
    const rows = await this.members.listInStore(storeId)
    const pending = rows.filter((row) => row.invite_pending).map((row) => row.id)
    return presentMembers(rows, await this.members.inviteExpiries(pending))
  }

  async add(
    storeId: string,
    input: { email: string; name?: string; role: StoreRole } & MemberPartnerInput,
    actor: User
  ) {
    const store = await Store.findOrFail(storeId)
    const email = input.email.trim().toLowerCase()

    const user = await this.write(storeId, async (trx) => {
      let person = await User.findByEmail(email, { client: trx })
      if (!person) {
        // Unusable random password until they create theirs from the invite.
        person = await User.create(
          {
            email,
            // users.name is required; the e-mail's local part until they change it.
            name: input.name?.trim() || email.split('@')[0],
            password: randomBytes(24).toString('base64url'),
            invitePending: true,
          },
          { client: trx }
        ).catch((error) => {
          // Someone added the same address at the same moment: adding again links it.
          if (error?.code === '23505') {
            throw new AppException(
              'Essa pessoa acabou de ser cadastrada. Adicione de novo para incluí-la na equipe.',
              409,
              'E_EMAIL_TAKEN'
            )
          }
          throw error
        })
      }
      const membership = await this.members.findInStore(storeId, person.id, trx)
      if (membership) {
        throw new AppException(
          membership.disabled_at
            ? 'Essa pessoa já faz parte da equipe, com o acesso desativado. Reative pela lista.'
            : 'Essa pessoa já faz parte da equipe.',
          409,
          'E_ALREADY_MEMBER'
        )
      }
      const partnerId = await this.partnerFor(trx, storeId, input.role, input, person.id)
      await this.members.insertInStore(
        storeId,
        {
          userId: person.id,
          role: input.role,
          partnerId,
          partnerRole: partnerId ? (input.partnerRole ?? PartnerMemberRole.ATTENDANT) : null,
        },
        trx
      )
      return person
    })

    // A new account, or one that never accepted an earlier invite: the invite.
    const invited = user.invitePending
    await this.invites.welcome(user, store, input.role, actor)
    return { member: await this.find(storeId, user.id), invited }
  }

  /** A new invite link for a member who hasn't set a password or signed in yet. */
  async resendInvite(storeId: string, userId: string, actor: User) {
    return await this.invites.resend(await Store.findOrFail(storeId), userId, actor)
  }

  async changeRole(
    storeId: string,
    userId: string,
    role: StoreRole,
    partnerInput: MemberPartnerInput = {}
  ) {
    await this.write(storeId, async (trx) => {
      const current = await this.requireMembership(trx, storeId, userId)
      const change = roleChange(
        current,
        {
          role,
          partnerId: partnerInput.partnerId,
          newPartner: Boolean(partnerInput.newPartner),
          partnerRole: partnerInput.partnerRole,
        },
        PartnerMemberRole.ATTENDANT
      )
      if (!change) return
      if (holdsManagement(current) && role !== StoreRole.MANAGER) {
        await this.assertAnotherManager(trx, storeId, userId)
      }
      const partnerId = change.keepsPartner
        ? current.partner_id
        : await this.partnerFor(trx, storeId, role, partnerInput, userId)
      await this.members.updateInStore(
        storeId,
        userId,
        { role, partner_id: partnerId, partner_role: change.partnerRole },
        trx
      )
    })
    return await this.find(storeId, userId)
  }

  async remove(storeId: string, userId: string) {
    await this.write(storeId, async (trx) => {
      const current = await this.requireMembership(trx, storeId, userId)
      if (holdsManagement(current)) await this.assertAnotherManager(trx, storeId, userId)
      await this.members.deleteInStore(storeId, userId, trx)
      await endSessionsIfNoStore(trx, userId)
    })
  }

  /**
   * Switches the person's access to this store off (their sessions end, so
   * open panels sign out; other stores they belong to keep working after
   * they sign in again) or back on with the same role.
   */
  async setAccess(storeId: string, userId: string, enabled: boolean, actor: User) {
    if (userId === actor.id) {
      throw new AppException('Você não pode desativar o seu próprio acesso.', 409, 'E_SELF_ACCESS')
    }
    await this.write(storeId, async (trx) => {
      const current = await this.requireMembership(trx, storeId, userId)
      if (Boolean(current.disabled_at) === !enabled) return
      if (!enabled) {
        await this.assertNotSuperUser(trx, userId)
        if (holdsManagement(current)) await this.assertAnotherManager(trx, storeId, userId)
      }
      await this.members.updateInStore(
        storeId,
        userId,
        { disabled_at: enabled ? null : new Date(), disabled_by: enabled ? null : actor.id },
        trx
      )
      // Nothing left to do signed in: the sessions end. With another store,
      // they keep working there (this store's requests are refused anyway).
      if (!enabled) await endSessionsIfNoStore(trx, userId)
    })
    return await this.find(storeId, userId)
  }

  /**
   * Signs the person out everywhere (e.g. a lost phone), without touching
   * their access. Sessions aren't per store, so only someone who manages
   * every store the person works in (or a super user) can do it.
   */
  async revokeSessions(storeId: string, userId: string, actor: User) {
    if (userId === actor.id) {
      throw new AppException(
        'Para encerrar as suas sessões, use Configurações > Sessões ativas.',
        409,
        'E_SELF_ACCESS'
      )
    }
    return await this.write(storeId, async (trx) => {
      await this.requireMembership(trx, storeId, userId)
      await this.assertNotSuperUser(trx, userId)
      if (
        !actor.superUser &&
        (await this.members.worksBeyondManager(storeId, userId, actor.id, trx))
      ) {
        throw new AppException(
          'Essa pessoa também trabalha em outra loja. Ela pode encerrar as sessões em Configurações > Sessões ativas.',
          409,
          'E_OTHER_STORES'
        )
      }
      return await endSessions(trx, userId)
    })
  }

  /** A team write: inside a transaction holding the store's lock. */
  private async write<T>(storeId: string, work: (trx: TransactionClientContract) => Promise<T>) {
    return await db.transaction(async (trx) => {
      await this.stores.lock(storeId, trx)
      return await work(trx)
    })
  }

  private async find(storeId: string, userId: string) {
    const members = await this.list(storeId)
    return members.find((member) => member.id === userId)!
  }

  /**
   * The partner of a member with role `partner`: an existing partner of
   * this store, or a new one created with the invite. Null for other roles.
   */
  private async partnerFor(
    trx: TransactionClientContract,
    storeId: string,
    role: StoreRole,
    input: MemberPartnerInput,
    userId: string
  ) {
    if (role !== StoreRole.PARTNER) return null
    if (await this.members.isSuperUser(userId, trx)) {
      throw new AppException(
        'Administradores da plataforma não podem ser parceiros.',
        409,
        'E_SUPER_USER'
      )
    }
    if (input.newPartner) {
      const partner = await this.partners.create(storeId, input.newPartner, trx)
      return partner.id
    }
    if (!input.partnerId) {
      throw new AppException(
        'Escolha o parceiro para quem essa pessoa vai vender.',
        422,
        'E_PARTNER_REQUIRED'
      )
    }
    const partner = await this.partners.findInStore(storeId, input.partnerId, trx)
    return partner.id
  }

  private async assertNotSuperUser(trx: TransactionClientContract, userId: string) {
    if (await this.members.isSuperUser(userId, trx)) {
      throw new AppException(
        'Administradores da plataforma não podem ser desativados por aqui.',
        409,
        'E_SUPER_USER'
      )
    }
  }

  private async requireMembership(trx: TransactionClientContract, storeId: string, userId: string) {
    const row = await this.members.findInStore(storeId, userId, trx)
    if (!row) throw new AppException('Membro não encontrado nesta loja.', 404)
    return row
  }

  private async assertAnotherManager(
    trx: TransactionClientContract,
    storeId: string,
    userId: string
  ) {
    if (!(await this.members.hasOtherManagerInStore(storeId, userId, trx))) {
      throw new AppException(
        'A loja precisa de pelo menos um gerente com acesso. Promova outra pessoa antes.',
        409,
        'E_LAST_MANAGER'
      )
    }
  }
}
