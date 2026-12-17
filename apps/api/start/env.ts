/*
|--------------------------------------------------------------------------
| Environment variables service
|--------------------------------------------------------------------------
|
| The `Env.create` method creates an instance of the Env service. The
| service validates the environment variables and also cast values
| to JavaScript data types.
|
*/

import { Env } from '@adonisjs/core/env'

export default await Env.create(new URL('../', import.meta.url), {
  NODE_ENV: Env.schema.enum(['development', 'production', 'test'] as const),
  PORT: Env.schema.number(),
  APP_KEY: Env.schema.string(),
  HOST: Env.schema.string({ format: 'host' }),
  LOG_LEVEL: Env.schema.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']),
  APP_URL: Env.schema.string({ format: 'url', tld: false }),
  FRONTEND_URL: Env.schema.string({ format: 'url', tld: false }),
  /** The web as the API reaches it (Docker: http://web:3000), for the menu's picture; default FRONTEND_URL. */
  WEB_INTERNAL_URL: Env.schema.string.optional({ format: 'url', tld: false }),
  /** More origins allowed to write with the session cookie (comma-separated); usually empty. */
  TRUSTED_ORIGINS: Env.schema.string.optional(),

  AUTH_COOKIE_NAME: Env.schema.string(),
  AUTH_COOKIE_ENABLED: Env.schema.boolean(),
  /** Cookie domain when web and API are on different subdomains (".example.com"). */
  COOKIE_DOMAIN: Env.schema.string.optional(),

  ADMIN_USER: Env.schema.string({ format: 'email' }),
  ADMIN_PASS: Env.schema.string(),

  DB_HOST: Env.schema.string({ format: 'host' }),
  DB_PORT: Env.schema.number(),
  DB_USER: Env.schema.string(),
  DB_PASSWORD: Env.schema.string.optional(),
  DB_DATABASE: Env.schema.string(),

  REDIS_HOST: Env.schema.string({ format: 'host' }),
  REDIS_PORT: Env.schema.number(),
  REDIS_PASSWORD: Env.schema.string.optional(),

  FIREBASE_PROJECT_ID: Env.schema.string.optional(),
  FIREBASE_CLIENT_EMAIL: Env.schema.string.optional(),
  FIREBASE_PRIVATE_KEY: Env.schema.string.optional(),

  DRIVE_DISK: Env.schema.enum(['fs', 's3', 'r2'] as const),

  AWS_ACCESS_KEY_ID: Env.schema.string.optional(),
  AWS_SECRET_ACCESS_KEY: Env.schema.string.optional(),
  AWS_REGION: Env.schema.string.optional(),
  S3_BUCKET: Env.schema.string.optional(),

  R2_KEY: Env.schema.string.optional(),
  R2_SECRET: Env.schema.string.optional(),
  R2_BUCKET: Env.schema.string.optional(),
  R2_ENDPOINT: Env.schema.string.optional(),

  LIMITER_STORE: Env.schema.enum(['redis', 'memory'] as const),

  /** Development only: a local Pix gateway to try the checkout without credentials. */
  PAYMENTS_FAKE_GATEWAY: Env.schema.boolean.optional(),
  /**
   * Development only: with Mercado Pago test credentials, offer the virtual
   * Point machine (serial SBX0000001) and simulate its results (ADR 0020).
   */
  MERCADO_PAGO_POINT_SANDBOX: Env.schema.boolean.optional(),
  /** Guest requests per client IP per minute (default 120). */
  PUBLIC_RATE_LIMIT: Env.schema.number.optional(),
  /** Requests per signed-in user per minute (default 300). */
  USER_RATE_LIMIT: Env.schema.number.optional(),
  /** Public orders per IP every 10 minutes (default 10). */
  PUBLIC_ORDER_RATE_LIMIT: Env.schema.number.optional(),
  /** Customer history sign-ins started per IP every 10 minutes (default 30). */
  CUSTOMER_LOGIN_RATE_LIMIT: Env.schema.number.optional(),

  /*
  |----------------------------------------------------------
  | Store assistant. Each store sets its own model and API key in the panel.
  |----------------------------------------------------------
  */
  /** Messages a store may send the assistant per business day (default 200). */
  ASSISTANT_DAILY_LIMIT: Env.schema.number.optional(),
  /** AI turns the WhatsApp attendant may take per store and business day (default 300; ADR 0030). */
  WHATSAPP_ATTENDANT_DAILY_LIMIT: Env.schema.number.optional(),
  /**
   * Development and e2e only (ignored in production): a scripted model that
   * calls the tools by keyword, to try the assistant without a key.
   */
  ASSISTANT_FAKE_MODEL: Env.schema.boolean.optional(),

  /*
  |----------------------------------------------------------
  | WhatsApp Cloud API (ADR 0025): the Tech Provider app whose Embedded
  | Signup connects each store's number. Off without app id, secret,
  | configuration and verify token (or WHATSAPP_FAKE in development).
  |----------------------------------------------------------
  */
  WHATSAPP_APP_ID: Env.schema.string.optional(),
  /** Exchanges the signup code and checks X-Hub-Signature-256. */
  WHATSAPP_APP_SECRET: Env.schema.string.optional(),
  /** Facebook Login for Business configuration of Embedded Signup. */
  WHATSAPP_CONFIG_ID: Env.schema.string.optional(),
  /** Graph API version of every call (default v24.0). */
  WHATSAPP_GRAPH_VERSION: Env.schema.string.optional(),
  /** Answered to Meta's verification of our override callback. */
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: Env.schema.string.optional(),
  /** Override callback (default <APP_URL>/api/v1/webhooks/whatsapp); a tunnel in development. */
  WHATSAPP_WEBHOOK_URL: Env.schema.string.optional(),
  /** Development and e2e only (ignored in production): no calls to Meta, messages only logged. */
  WHATSAPP_FAKE: Env.schema.boolean.optional(),

  GOOGLE_CLIENT_ID: Env.schema.string.optional(),
  GOOGLE_CLIENT_SECRET: Env.schema.string.optional(),
  GOOGLE_CALLBACK_URL: Env.schema.string.optional(),

  TWITTER_CLIENT_ID: Env.schema.string.optional(),
  TWITTER_CLIENT_SECRET: Env.schema.string.optional(),
  TWITTER_CALLBACK_URL: Env.schema.string.optional(),

  FACEBOOK_CLIENT_ID: Env.schema.string.optional(),
  FACEBOOK_CLIENT_SECRET: Env.schema.string.optional(),
  FACEBOOK_CALLBACK_URL: Env.schema.string.optional(),

  HEALTH_CHECK_MONITORING_TOKEN: Env.schema.string(),
  HEALTH_CHECK_MONITORING_ALLOWLIST: Env.schema.string.optional(),

  HEALTH_DISK_WARN_PCT: Env.schema.number.optional(),
  HEALTH_DISK_FAIL_PCT: Env.schema.number.optional(),

  HEALTH_MEM_HEAP_WARN_MB: Env.schema.number.optional(),
  HEALTH_MEM_HEAP_FAIL_MB: Env.schema.number.optional(),

  HEALTH_MEM_RSS_WARN_MB: Env.schema.number.optional(),
  HEALTH_MEM_RSS_FAIL_MB: Env.schema.number.optional(),

  HEALTH_DB_CONN_WARN: Env.schema.number.optional(),
  HEALTH_DB_CONN_FAIL: Env.schema.number.optional(),

  HEALTH_REDIS_MEM_WARN_MB: Env.schema.number.optional(),
  HEALTH_REDIS_MEM_FAIL_MB: Env.schema.number.optional(),

  /*
  |----------------------------------------------------------
  | Variables for configuring @adonisjs/queue
  |----------------------------------------------------------
  */
  QUEUE_DRIVER: Env.schema.enum.optional(['redis', 'database', 'sync'] as const),
  /** Redis key prefix of the job queue (default "react-menu:"). */
  QUEUE_REDIS_PREFIX: Env.schema.string.optional(),

  /*
  |----------------------------------------------------------
  | Mail (@adonisjs/mail). All optional: development defaults to Mailpit
  | on localhost:1025.
  |----------------------------------------------------------
  */
  MAIL_MAILER: Env.schema.enum.optional(['smtp', 'resend'] as const),
  MAIL_FROM_NAME: Env.schema.string.optional(),
  MAIL_FROM_ADDRESS: Env.schema.string.optional({ format: 'email' }),
  SMTP_HOST: Env.schema.string.optional({ format: 'host' }),
  SMTP_PORT: Env.schema.number.optional(),
  SMTP_SECURE: Env.schema.boolean.optional(),
  SMTP_USERNAME: Env.schema.string.optional(),
  SMTP_PASSWORD: Env.schema.string.optional(),
  /** Resend (MAIL_MAILER=resend): an API key with "Sending access". */
  RESEND_API_KEY: Env.schema.string.optional(),

  /**
   * e2e only: keeps the last sign-in code per e-mail in memory and exposes it
   * at GET /api/v1/__e2e/two-factor-code. The app refuses to boot with it in
   * production.
   */
  E2E_TEST_HOOKS: Env.schema.boolean.optional(),
  /**
   * Per user: sign-ins that reach the second step in 15 minutes, and wrong
   * codes in an hour (defaults 10 and 10). The e2e run raises them: every
   * test signs in as the same admin.
   */
  TWO_FACTOR_START_LIMIT: Env.schema.number.optional(),
  TWO_FACTOR_FAILURE_LIMIT: Env.schema.number.optional(),
  /**
   * The GeoIP country database (ADR 0028), downloaded by the worker every
   * month. Default `geoip/dbip-country-lite.mmdb` in the API folder; the API
   * and the worker must see the same file.
   */
  GEOIP_DATABASE_PATH: Env.schema.string.optional(),

  /**
   * OpenTelemetry (config/otel.ts). On only with an endpoint; the standard
   * OTEL_EXPORTER_OTLP_* variables (headers, protocol) are read by the SDK.
   */
  // Empty in compose when unused: no URL format check.
  OTEL_EXPORTER_OTLP_ENDPOINT: Env.schema.string.optional(),
  OTEL_SERVICE_NAME: Env.schema.string.optional(),
  /** Share of traces kept, 0–1 (default 1: everything). */
  OTEL_TRACES_SAMPLE_RATIO: Env.schema.number.optional(),
  /** Shown on every trace and log: the deployed version and environment. */
  APP_NAME: Env.schema.string.optional(),
  APP_VERSION: Env.schema.string.optional(),
  APP_ENV: Env.schema.string.optional(),
})
