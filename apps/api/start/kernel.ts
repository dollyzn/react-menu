/*
|--------------------------------------------------------------------------
| HTTP kernel file
|--------------------------------------------------------------------------
|
| The HTTP kernel file is used to register the middleware with the server
| or the router.
|
*/

import router from '@adonisjs/core/services/router'
import server from '@adonisjs/core/services/server'
import { otelRunning } from '#helpers/otel'

/**
 * The error handler is used to convert an exception
 * to a HTTP response.
 */
server.errorHandler(() => import('#exceptions/handler'))

/**
 * The server middleware stack runs middleware on all the HTTP
 * requests, even if there is no route registered for
 * the request URL.
 */
server.use([
  () => import('#middleware/container_bindings_middleware'),
  () => import('#middleware/force_json_response_middleware'),
  () => import('@adonisjs/cors/cors_middleware'),
  () => import('#middleware/cookie_auth_middleware'),
])

/**
 * The router middleware stack runs middleware on all the HTTP
 * requests with a registered route.
 */
router.use([
  () => import('@adonisjs/core/bodyparser_middleware'),
  () => import('@adonisjs/auth/initialize_auth_middleware'),
  // Only when OpenTelemetry runs (production with an endpoint; #helpers/otel).
  ...(otelRunning() ? [() => import('@adonisjs/otel/otel_middleware')] : []),
  () => import('#middleware/initialize_bouncer_middleware'),
  // Before named middleware (auth, throttle): a replayed retry costs nothing.
  () => import('#middleware/idempotency_middleware'),
])

/**
 * Named middleware collection must be explicitly assigned to
 * the routes or the routes group.
 */
export const middleware = router.named({
  auth: () => import('#middleware/auth_middleware'),
  silentAuth: () => import('#middleware/silent_auth_middleware'),
  storeAccess: () => import('#middleware/store_access_middleware'),
  storeRole: () => import('#middleware/store_role_middleware'),
  superUser: () => import('#middleware/super_user_middleware'),
})
