import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import env from '#start/env'
import { inject } from '@adonisjs/core'
import SocialAuthService from '#services/social_auth_service'
import AppException from '#exceptions/app_exception'
import { ok } from '#helpers/api_response'
import { enabledSocialProviders, isEnabledSocialProvider } from '#helpers/social_providers'
import { GoogleDriver } from '@adonisjs/ally/drivers/google'
import { TwitterDriver } from '@adonisjs/ally/drivers/twitter'
import { FacebookDriver } from '@adonisjs/ally/drivers/facebook'

/**
 * Sign in with a social account (popup flow, see apps/web app/app/(auth)/social):
 * the OAuth dance here, the rules in `SocialAuthService`.
 */
@inject()
export default class SocialAuthController {
  constructor(private socialAuth: SocialAuthService) {}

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

      const result = await this.socialAuth.signIn(provider, await driver.user(), {
        request,
        response,
        auth,
      })
      if ('refused' in result) return redirect(result.refused)
      // The second step continues on the login page (its cookie is set).
      if (result.status === 'two_factor') {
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
}
