import { randomUUID } from 'node:crypto'
import type { MultipartFile } from '@adonisjs/core/bodyparser'
import { inject } from '@adonisjs/core'
import drive from '@adonisjs/drive/services/main'
import db from '@adonisjs/lucid/services/db'
import AppException from '#exceptions/app_exception'
import { deleteUpload } from '#helpers/uploads'
import { assertOwnPassword } from '#helpers/own_password'
import type User from '#models/user'
import { uploadPlaceholder } from '#helpers/image_placeholder'
import LoginChallengeRepository from '#repositories/login_challenge_repository'
import SessionRepository from '#repositories/session_repository'
import { presentSessions } from '#security/sessions'

const AVATAR_PREFIX = 'avatars'

type TokenId = string | number | undefined

/** The signed-in user's own account: sessions, profile, photo and password. */
@inject()
export default class AccountService {
  constructor(
    private sessionRows: SessionRepository,
    private challenges: LoginChallengeRepository
  ) {}

  /** Sessions that are still valid, the current one first, then by last activity. */
  async sessions(user: User, currentId: TokenId) {
    return presentSessions(
      await this.sessionRows.listValid(user.id),
      await this.sessionRows.trustedDeviceIds(user.id),
      currentId
    )
  }

  /** Ends another session of this user. The current one ends with "Sair". */
  async revokeSession(user: User, id: number, currentId: TokenId) {
    if (String(id) === String(currentId)) {
      throw new AppException('Para encerrar esta sessão, use "Sair".', 422, 'E_CURRENT_SESSION')
    }
    // Already gone (revoked in another tab, expired): nothing left to do.
    return await db.transaction((trx) => this.sessionRows.revoke(user.id, id, trx))
  }

  /** Every session but this one; their trusted devices ask for the second step again. */
  async revokeOtherSessions(user: User, currentId: TokenId) {
    await db.transaction((trx) => this.sessionRows.endOthers(user.id, currentId, trx))
  }

  async updateProfile(user: User, data: { name: string }) {
    user.name = data.name
    await user.save()
    return user
  }

  async setAvatar(user: User, file: MultipartFile) {
    const previous = user.avatarUrl
    const key = `${AVATAR_PREFIX}/${user.id}_${randomUUID()}.${file.extname}`
    const blur = await uploadPlaceholder(file)
    await file.moveToDisk(key)
    user.avatarUrl = await drive.use().getUrl(key)
    user.avatarBlur = blur
    await user.save()
    await deleteUpload(previous, AVATAR_PREFIX)
    return user
  }

  /** Back to the generated avatar. Repeating it is harmless. */
  async removeAvatar(user: User) {
    const previous = user.avatarUrl
    if (previous) {
      user.avatarUrl = null
      user.avatarBlur = null
      await user.save()
      await deleteUpload(previous, AVATAR_PREFIX)
    }
    return user
  }

  /**
   * Needs the current password (a session left open is not enough to take
   * the account). Wrong guesses are limited like the login; on success
   * every other session ends, and so does a sign-in started with the old
   * password and still waiting for its code (like a reset).
   */
  async changePassword(
    user: User,
    data: { currentPassword: string; password: string },
    currentId: TokenId
  ) {
    await assertOwnPassword(user, data.currentPassword, 'A senha atual não confere.')

    await db.transaction(async (trx) => {
      user.useTransaction(trx)
      user.password = data.password
      await user.save()
      await this.sessionRows.endOthers(user.id, currentId, trx)
      await this.challenges.dropPending(user.id, trx)
    })
  }
}
