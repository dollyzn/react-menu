import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'

/** Guards the platform's own routes (`/admin/*`). Must run after the auth middleware. */
export default class SuperUserMiddleware {
  async handle({ bouncer }: HttpContext, next: NextFn) {
    await bouncer.authorize('superUser')
    return next()
  }
}
