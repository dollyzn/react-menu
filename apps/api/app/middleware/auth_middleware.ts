import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import type { Authenticators } from '@adonisjs/auth/types'
import { setUser } from '@adonisjs/otel/helpers'
import { UserStatusEnum } from '#enums/user_status'

/** Authenticates the request and refuses guests and inactive accounts. */
export default class AuthMiddleware {
  async handle(
    ctx: HttpContext,
    next: NextFn,
    options: {
      guards?: (keyof Authenticators)[]
    } = {}
  ) {
    await ctx.auth.authenticateUsing(options.guards)

    const user = ctx.auth.user

    if (!user) {
      return ctx.response.unauthorized({
        success: false,
        error: 'Usuário não autenticado',
        code: 'E_UNAUTHORIZED_ACCESS',
      })
    }

    // An account switched off by an admin keeps no access, even with a valid token.
    if (user.status !== UserStatusEnum.ACTIVE) {
      return ctx.response.forbidden({
        success: false,
        error: 'Sua conta está inativa. Entre em contato com o administrador.',
        code: 'E_USER_INACTIVE',
      })
    }

    // On the request's trace (a no-op without OpenTelemetry): by id, no e-mail.
    setUser({ id: user.id })

    return next()
  }
}
