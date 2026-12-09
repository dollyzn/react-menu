import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import User from '#models/user'
import UserSocialAccount from '#models/user_social_account'
import env from '#start/env'
import { inject } from '@adonisjs/core'
import AuthService from '#services/auth_service'
import AppException from '#exceptions/app_exception'
import { ok } from '#helpers/api_response'
import { enabledSocialProviders, isEnabledSocialProvider } from '#helpers/social_providers'
import { UserStatusEnum } from '#enums/user_status'
import { markEmailVerified } from '#helpers/user_activity'
import { DateTime } from 'luxon'
import { GoogleDriver } from '@adonisjs/ally/drivers/google'
import { TwitterDriver } from '@adonisjs/ally/drivers/twitter'
import { FacebookDriver } from '@adonisjs/ally/drivers/facebook'
import vine from '@vinejs/vine'

/** The provider's address, normalized like `normalizeEmail()` in the team and user validators. */
const providerEmail = vine.create(vine.string().trim().email().normalizeEmail())

/**
 * Sign in with a social account (popup flow, see apps/web app/app/(auth)/social).
 * Only links to existing accounts: staff are added by a manager first, and
 * the provider's e-mail must be verified.
 */
@inject()
export default class SocialAuthController {
  constructor(private authService: AuthService) {}

  /** The providers configured on this server (the login page shows their buttons). */
  async providers() {
    return ok({ providers: enabledSocialProviders() })
  }

  /**
   * The popup navigates here and is sent on to the provider. Only Ally's
   * `redirect()` stores the CSRF state cookie the callback checks
   * (`redirectUrl()` builds a URL without it), so this answers with a real
   * redirect instead of returning the URL.
   */
  async redirect({ params, ally, response }: HttpContext) {
    if (!isEnabledSocialProvider(params.provider)) {
      return this.backToApp(response, 'Este login está indisponível agora.')
    }
    await ally.use(params.provider).redirect()
  }

  async callback({ params, auth, request, response, ally }: HttpContext) {
    const provider = this.provider(params.provider)
    const redirect = (message?: string) => this.backToApp(response, message)

    try {
      const driver = ally.use(provider)

      const validationError = this.validateDriver(driver)
      if (validationError) return redirect(validationError)

      const socialUser = await driver.user()

      if (!socialUser.email) {
        return redirect('O provedor não retornou um e-mail.')
      }
      // Anyone can put an unconfirmed address on some providers' accounts.
      if (socialUser.emailVerificationState === 'unverified') {
        return redirect('Confirme seu e-mail na conta do provedor e tente de novo.')
      }

      // Normalized like the addresses saved by the team screens (Gmail dots, +tags).
      const email = await providerEmail.validate(socialUser.email).catch(() => null)
      const user = email ? await User.findByEmail(email) : null

      if (!user) {
        return redirect(
          'Não há acesso ao painel para este e-mail. Peça à gerência da loja para adicionar você à equipe.'
        )
      }
      if (user.status !== UserStatusEnum.ACTIVE) {
        return redirect('Esta conta está desativada. Fale com a gerência da loja.')
      }
      const blocker = await this.authService.signInBlocker(user)
      if (blocker) return redirect(blocker)

      await this.saveOrUpdateSocialAccount(provider, socialUser, user.id)
      // The provider vouches for the address.
      if (socialUser.emailVerificationState === 'verified') await markEmailVerified(user.id)
      // Google is the first factor only: the second step (cookie set here)
      // continues on the login page, unless this device is trusted.
      const result = await this.authService.afterFirstFactor(
        user,
        { request, response, auth },
        'google'
      )
      if ('twoFactor' in result) {
        return response.redirect(`${env.get('FRONTEND_URL')}/app/social?twoFactor=1`)
      }

      return redirect()
    } catch (error) {
      logger.error({ err: error, provider }, 'social login failed')
      return redirect('Não foi possível entrar agora. Tente de novo.')
    }
  }

  /** Back to the web's /app/social, which reports to the login page (`?error=` when it failed). */
  private backToApp(response: HttpContext['response'], message?: string) {
    const query = message ? `?error=${encodeURIComponent(message)}` : ''
    return response.redirect(`${env.get('FRONTEND_URL')}/app/social${query}`)
  }

  private provider(value: string) {
    if (!isEnabledSocialProvider(value)) {
      throw new AppException('Login social indisponível.', 404, 'E_SOCIAL_PROVIDER_DISABLED')
    }
    return value
  }

  private validateDriver(driver: GoogleDriver | TwitterDriver | FacebookDriver): string | null {
    if (driver.accessDenied()) {
      return 'Você cancelou o login.'
    }

    if (driver.stateMisMatch()) {
      return 'O login expirou. Tente de novo.'
    }

    if (driver.hasError()) {
      return driver.getError() || 'O provedor recusou o login.'
    }

    return null
  }

  private async saveOrUpdateSocialAccount(
    provider: string,
    socialUser: Awaited<
      | ReturnType<GoogleDriver['user']>
      | ReturnType<TwitterDriver['user']>
      | ReturnType<FacebookDriver['user']>
    >,
    userId: string
  ): Promise<void> {
    const expiresAt =
      'expiresIn' in socialUser.token && socialUser.token.expiresIn
        ? DateTime.fromMillis(Date.now() + socialUser.token.expiresIn * 1000)
        : null

    const refreshToken = 'refreshToken' in socialUser.token ? socialUser.token.refreshToken : null

    const socialAccount = await UserSocialAccount.firstOrCreate(
      {
        provider: provider,
        providerUserId: socialUser.id,
      },
      {
        userId: userId,
        accessToken: socialUser.token.token,
        refreshToken: refreshToken,
        expiresAt: expiresAt,
      }
    )

    socialAccount.merge({
      accessToken: socialUser.token.token,
      refreshToken,
      expiresAt,
    })

    await socialAccount.save()
  }
}
