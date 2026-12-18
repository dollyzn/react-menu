import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import vine from '@vinejs/vine'
import User from '#models/user'
import UserSocialAccount from '#models/user_social_account'
import { markEmailVerified } from '#helpers/user_activity'
import AuthService from '#services/auth_service'

/** The provider's address, normalized like `normalizeEmail()` in the team and user validators. */
const providerEmail = vine.create(vine.string().trim().email().normalizeEmail())

/** What the provider told about the person (Ally's user, the parts we read). */
export type ProviderUser = {
  id: string
  email: string | null
  emailVerificationState: 'verified' | 'unverified' | 'unsupported'
}

/** How a provider sign-in ended: signed in, the second step to go, or why not. */
export type SocialSignIn = { status: 'signed_in' } | { status: 'two_factor' } | { refused: string }

/**
 * Sign in with a social account. Only links to existing accounts: staff are
 * added by a manager first, and the provider's e-mail must be verified. The
 * provider is the first factor only: the second step follows like after the
 * password. Its access tokens are never kept: nothing here calls the
 * provider after the sign-in.
 */
@inject()
export default class SocialAuthService {
  constructor(private authService: AuthService) {}

  async signIn(
    provider: string,
    socialUser: ProviderUser,
    ctx: Pick<HttpContext, 'request' | 'response' | 'auth'>
  ): Promise<SocialSignIn> {
    if (!socialUser.email) return { refused: 'O provedor não retornou um e-mail.' }
    // Anyone can put an unconfirmed address on some providers' accounts.
    if (socialUser.emailVerificationState === 'unverified') {
      return { refused: 'Confirme seu e-mail na conta do provedor e tente de novo.' }
    }

    // Normalized like the addresses saved by the team screens (Gmail dots, +tags).
    const email = await providerEmail.validate(socialUser.email).catch(() => null)
    const user = email ? await User.findByEmail(email) : null
    if (!user) {
      return {
        refused:
          'Não há acesso ao painel para este e-mail. Peça à gerência da loja para adicionar você à equipe.',
      }
    }
    const blocker = await this.authService.signInBlocker(user)
    if (blocker) return { refused: blocker }

    await this.link(provider, socialUser.id, user.id)
    // The provider vouches for the address.
    if (socialUser.emailVerificationState === 'verified') await markEmailVerified(user.id)
    // The second step's cookie is set here; it continues on the login page,
    // unless this device is trusted.
    const result = await this.authService.afterFirstFactor(user, ctx, 'google')
    return 'twoFactor' in result ? { status: 'two_factor' } : { status: 'signed_in' }
  }

  /** The provider account, linked to the user who signed in with it (once per provider id). */
  private async link(provider: string, providerUserId: string, userId: string) {
    await UserSocialAccount.updateOrCreate({ provider, providerUserId }, { userId })
  }
}
