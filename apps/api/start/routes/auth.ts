import router from '@adonisjs/core/services/router'
import { middleware } from '#start/kernel'
import { throttle } from '#start/limiter'
import { touchLastSeen } from '#helpers/user_activity'

const AuthController = () => import('#controllers/auth_controller')
const SocialAuthController = () => import('#controllers/social_auth_controller')

export default function authRoutes() {
  router
    .group(() => {
      router.post('/login', [AuthController, 'login']).as('auth.login')
      router
        .post('/forgot-password', [AuthController, 'forgotPassword'])
        .as('auth.forgotPassword')
        .use(throttle)
      router
        .post('/reset-password', [AuthController, 'resetPassword'])
        .as('auth.resetPassword')
        .use(throttle)
      router
        .post('/secure-account', [AuthController, 'secureAccount'])
        .as('auth.secureAccount')
        .use(throttle)
      router
        .group(() => {
          router.get('/', [AuthController, 'twoFactorChallenge']).as('twoFactor.show')
          router.post('/', [AuthController, 'verifyTwoFactor']).as('twoFactor.verify')
          router.post('/resend', [AuthController, 'resendTwoFactor']).as('twoFactor.resend')
        })
        .prefix('/two-factor')
        .use(throttle)
      router.get('/me', [AuthController, 'me']).use([middleware.auth(), throttle]).as('auth.me')
      // The panel's heartbeat while it is open and visible ("online" on the team page).
      router
        .get('/presence', async ({ auth, response }) => {
          await touchLastSeen(auth.getUserOrFail().id)
          return response.noContent()
        })
        .use([middleware.auth(), throttle])
        .as('auth.presence')

      router
        .delete('/logout', [AuthController, 'logout'])
        .as('auth.logout')
        .use([middleware.auth(), throttle])

      router
        .group(() => {
          router.get('/providers', [SocialAuthController, 'providers']).as('social.providers')
          router
            .get('/:provider/redirect', [SocialAuthController, 'redirect'])
            .as('social.redirect')
          router
            .get('/:provider/callback', [SocialAuthController, 'callback'])
            .as('social.callback')
        })
        .prefix('/social')
        .where('provider', /^(google|twitter|facebook)$/)
    })

    .prefix('/auth')
}
