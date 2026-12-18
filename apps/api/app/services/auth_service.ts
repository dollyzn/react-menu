import { waitTime } from '#helpers/wait_time'
import type { HttpContext } from '@adonisjs/core/http'
import type { AccessToken } from '@adonisjs/auth/access_tokens'
import app from '@adonisjs/core/services/app'
import limiter from '@adonisjs/limiter/services/main'
import string from '@adonisjs/core/helpers/string'
import User, { SESSION_TTL } from '#models/user'
import env from '#start/env'
import { inject } from '@adonisjs/core'
import TwoFactorService, { type FirstFactor } from '#services/two_factor_service'
import SecurityAlertService from '#services/security_alert_service'
import SessionRepository from '#repositories/session_repository'
import AppException from '#exceptions/app_exception'
import StoreRole from '#enums/store_role'
import { UserStatusEnum } from '#enums/user_status'
import { hasActiveStore } from '#helpers/membership'
import { errors as authErrors } from '@adonisjs/auth'

/** A claimed renewal leaves the old token this long, should the new one fail. */
const RENEWAL_GRACE_SECONDS = 60

type LoginPayload = {
  email: string
  password: string
}

@inject()
export default class AuthService {
  constructor(
    private twoFactor: TwoFactorService,
    private alerts: SecurityAlertService,
    private sessions: SessionRepository
  ) {}

  private sendCookie = env.get('AUTH_COOKIE_ENABLED', false)
  private cookieName = env.get('AUTH_COOKIE_NAME')

  /**
   * Issues an access token for the user and, when enabled, stores it in an
   * httpOnly cookie that expires together with the token. A new sign-in (not
   * a `renewal`) is recorded for the new-device alert (ADR 0028).
   */
  async createSession(
    user: User,
    ctx: Pick<HttpContext, 'request' | 'response' | 'auth'>,
    options: { signedInAt?: Date | null; trustedDeviceId?: string | null; renewal?: boolean } = {}
  ) {
    if (user.invitePending) {
      user.invitePending = false
      await user.save()
    }
    const accessToken = await ctx.auth.use('api').createToken(user)
    const serializedToken = accessToken.toJSON()
    // For "Sessões ativas": where it came from, and since when (a renewal
    // keeps the original sign-in time). Ending this session ends the trust
    // it was opened with.
    try {
      await this.sessions.stamp(accessToken.identifier, {
        userAgent: ctx.request.header('user-agent')?.slice(0, 512) ?? null,
        ip: ctx.request.ip(),
        signedInAt: options.signedInAt ?? new Date(),
        trustedDeviceId: options.trustedDeviceId ?? null,
      })
    } catch (error) {
      // Nobody got this token: it must not stay as a session.
      await User.accessTokens.delete(user, accessToken.identifier)
      throw error
    }

    if (!options.renewal) await this.alerts.signedIn(user, ctx.request)

    if (this.sendCookie && serializedToken.token) {
      ctx.response.cookie(this.cookieName, serializedToken.token, {
        httpOnly: true,
        // Lax (ADR 0019): links from other sites (an e-mail, the installed
        // app's launch) open the panel signed in. Writes from other sites are
        // still refused: Lax never sends it on them, and the origin check
        // (#helpers/trusted_origin) refuses any that carries it.
        sameSite: 'lax',
        secure: app.inProduction,
        maxAge: SESSION_TTL,
      })
    }

    return serializedToken
  }

  private clearAuthCookie(response: HttpContext['response']) {
    response.clearCookie(this.cookieName)
  }

  async login(data: LoginPayload, ctx: Pick<HttpContext, 'request' | 'response' | 'auth'>) {
    const { request } = ctx

    const loginLimiter = limiter.use({
      requests: 5,
      duration: '1 min',
      blockDuration: '5 min',
    })

    const key = `login_${request.ip()}_${data.email}`

    const [error, user] = await loginLimiter
      .penalize(key, () => User.verifyCredentials(data.email, data.password))
      .catch(async (failure) => {
        // Counted per account too, across IPs (alert 3, ADR 0028).
        if (failure instanceof authErrors.E_INVALID_CREDENTIALS) {
          await this.alerts.wrongPassword(data.email, request)
        }
        throw failure
      })

    if (error) {
      throw new AppException(
        `Muitas tentativas de login. Tente novamente em ${waitTime(error.response.availableIn)}.`,
        429
      )
    }

    return await this.afterFirstFactor(user, ctx)
  }

  /**
   * Password (or Google) passed: a trusted device signs in now, anything else
   * gets the second step (`twoFactor`: an e-mail code or the authenticator).
   */
  async afterFirstFactor(
    user: User,
    ctx: Pick<HttpContext, 'request' | 'response' | 'auth'>,
    firstFactor: FirstFactor = 'password'
  ) {
    // Before the second step: no code is sent to someone who can't get in.
    await this.assertCanSignIn(user)
    const next = await this.twoFactor.start(user, ctx, firstFactor)
    if ('challenge' in next) return { twoFactor: next.challenge }
    const serializedToken = await this.createSession(user, ctx, {
      trustedDeviceId: next.trustedDeviceId,
    })
    return { user: await this.sessionUser(user, serializedToken.expiresAt) }
  }

  /** The second step: the code is right, the session starts. */
  async completeTwoFactor(
    input: { code: string; recovery?: boolean; remember?: boolean },
    ctx: Pick<HttpContext, 'request' | 'response' | 'auth'>
  ) {
    // Access may have changed while the code was on its way: checked before
    // the code is used (a recovery code is single-use; `remember` trusts the browser).
    await this.assertCanSignIn(await this.twoFactor.pendingUser(ctx))
    const { user, trustedDeviceId } = await this.twoFactor.verify(ctx, input)
    const serializedToken = await this.createSession(user, ctx, { trustedDeviceId })
    return { user: await this.sessionUser(user, serializedToken.expiresAt) }
  }

  /**
   * Why this account can't open a session, or null. Staff need an active
   * account and a store they can access; super users and people allowed to
   * create stores (their first store comes after signing in) need none.
   */
  async signInBlocker(user: User): Promise<string | null> {
    if (user.status !== UserStatusEnum.ACTIVE) {
      return 'Sua conta está inativa. Entre em contato com o administrador.'
    }
    if (user.superUser || (await hasActiveStore(user.id)) || (await user.can('create_store'))) {
      return null
    }
    return 'Você não tem acesso a nenhuma loja no momento. Fale com a gerência da loja.'
  }

  private async assertCanSignIn(user: User) {
    const blocker = await this.signInBlocker(user)
    if (blocker) throw new AppException(blocker, 403, 'E_NO_STORE_ACCESS')
  }

  async logout(response: HttpContext['response'], auth: HttpContext['auth']) {
    const result = await auth.use('api').invalidateToken()
    this.clearAuthCookie(response)
    return result
  }

  /**
   * The current session. Sliding renewal: when less than half of the session
   * is left, a fresh token replaces it (new cookie, old token deleted), so
   * people who use the panel regularly never get logged out, while an
   * abandoned session still expires.
   */
  async me(
    user: User & { currentAccessToken?: AccessToken },
    ctx: Pick<HttpContext, 'request' | 'response' | 'auth'>
  ) {
    const current = user.currentAccessToken
    // Lost every store (or the account was switched off) while signed in:
    // the session ends here, and the panel shows the login.
    if (await this.signInBlocker(user)) {
      if (current) await User.accessTokens.delete(user, current.identifier)
      this.clearAuthCookie(ctx.response)
      throw new AppException('Sessão encerrada.', 401, 'E_UNAUTHORIZED_ACCESS')
    }
    const expiresAt = current?.expiresAt
    if (this.sendCookie && current && expiresAt && this.shouldRenew(expiresAt)) {
      const renewed = await this.renew(user, Object.assign(current, { expiresAt }), ctx)
      if (renewed) return await this.sessionUser(user, renewed.expiresAt)
    }
    return await this.sessionUser(user, expiresAt)
  }

  /**
   * A fresh token in place of `current`, by one request only: two tabs
   * loading at once would otherwise both renew it, and one of the new
   * sessions would linger in "Sessões ativas". The request that claims the
   * old token renews it and deletes it; the others keep their session as it
   * is (the winner's cookie takes over). Null then.
   */
  private async renew(
    user: User,
    current: AccessToken & { expiresAt: Date },
    ctx: Pick<HttpContext, 'request' | 'response' | 'auth'>
  ) {
    const origin = await this.sessions.claimRenewal(current.identifier, RENEWAL_GRACE_SECONDS)
    if (!origin) return null
    let renewed
    try {
      renewed = await this.createSession(user, ctx, {
        signedInAt: origin.signed_in_at,
        trustedDeviceId: origin.trusted_device_id,
        renewal: true,
      })
    } catch (error) {
      await this.sessions.restoreExpiry(current.identifier, current.expiresAt)
      throw error
    }
    await this.sessions.deleteToken(current.identifier)
    return renewed
  }

  private shouldRenew(expiresAt: Date) {
    return expiresAt.getTime() - Date.now() < string.milliseconds.parse(SESSION_TTL) / 2
  }

  /** SessionUser contract: the user, its permissions, and each store with its role. */
  private async sessionUser(user: User, tokenExpiresAt: Date | null | undefined) {
    await user.load((loader) =>
      loader
        // A store whose managers switched them off disappears from the panel.
        .preload('activeStores')
        .preload('role', (query) => query.preload('permissions'))
    )

    return {
      ...user.serialize(),
      stores: user.activeStores.map((store) => ({
        ...store.serialize(),
        role: user.superUser ? StoreRole.MANAGER : store.$extras.pivot_role,
        // Inside a partner (ADR 0024): its manager sees the commission, an attendant doesn't.
        partnerRole: user.superUser ? null : (store.$extras.pivot_partner_role ?? null),
      })),
      tokenExpiresAt: tokenExpiresAt ?? null,
    }
  }
}
