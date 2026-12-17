import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests for critical flows. Both apps are started here against a
 * dedicated database (`react-menu-e2e`) that is recreated and seeded on
 * every run; Postgres and Redis must be reachable with apps/api/.env.
 */
const API_PORT = 3334;
const WEB_PORT = 3100;

export const E2E_ADMIN = {
  email: "e2e-admin@example.com",
  password: "e2e-secret123",
};

export const API_URL = `http://localhost:${API_PORT}`;

/** The session cookie: both apps are told its name (e2e/fixtures.ts keeps it per user). */
export const AUTH_COOKIE = "session-token";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Per test. CI runs `next dev` on a small runner: a page's first compile
  // alone can take most of the default 30 s (login waits up to 60 s for it).
  timeout: process.env.CI ? 90_000 : 30_000,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command:
        "node ace migration:fresh --force && node ace db:seed && node ace serve",
      cwd: "../api",
      url: `${API_URL}/api/v1/auth/me`,
      // /auth/me answers 401 when the server is up.
      ignoreHTTPSErrors: true,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        PORT: String(API_PORT),
        // Upload URLs (seeded banner/logo) must point at this API.
        APP_URL: API_URL,
        DB_DATABASE: "react-menu-e2e",
        LIMITER_STORE: "memory",
        // Every e2e request comes from localhost.
        PUBLIC_ORDER_RATE_LIMIT: "10000",
        PUBLIC_RATE_LIMIT: "10000",
        // Nearly every test is the same admin: 300 a minute ran out on fast runs.
        USER_RATE_LIMIT: "10000",
        // Local Pix gateway: the checkout runs without Mercado Pago credentials.
        PAYMENTS_FAKE_GATEWAY: "true",
        // The store assistant answers with the scripted model (no provider key).
        ASSISTANT_FAKE_MODEL: "true",
        // WhatsApp without Meta (ADR 0025): a test number, messages kept in memory
        // and read through the e2e hooks.
        WHATSAPP_FAKE: "true",
        CUSTOMER_LOGIN_RATE_LIMIT: "10000",
        // Jobs of the e2e run stay apart from the dev worker's queue.
        QUEUE_REDIS_PREFIX: "react-menu-e2e:",
        DRIVE_DISK: "fs",
        AUTH_COOKIE_NAME: AUTH_COOKIE,
        FRONTEND_URL: `http://localhost:${WEB_PORT}`,
        ADMIN_USER: E2E_ADMIN.email,
        ADMIN_PASS: E2E_ADMIN.password,
        // "Entrar com Google" shows on every machine (the flow itself isn't run).
        GOOGLE_CLIENT_ID: "e2e-google-client",
        GOOGLE_CLIENT_SECRET: "e2e-google-secret", // gitleaks:allow (fake)
        GOOGLE_CALLBACK_URL: `${API_URL}/api/v1/auth/social/google/callback`,
        // No mail worker here: sign-in codes are read from GET /api/v1/__e2e/two-factor-code.
        E2E_TEST_HOOKS: "true",
        // Every test signs in as the same admin: the per-user sign-in limits
        // would stop the run after ten.
        TWO_FACTOR_START_LIMIT: "10000",
        TWO_FACTOR_FAILURE_LIMIT: "10000",
      },
    },
    {
      command: `pnpm exec next dev --port ${WEB_PORT}`,
      url: `http://localhost:${WEB_PORT}/app/login`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        NEXT_DIST_DIR: ".next-e2e",
        NEXT_PUBLIC_API_URL: `${API_URL}/api/v1`,
        NEXT_PUBLIC_AUTH_COOKIE_NAME: AUTH_COOKIE,
        NEXT_PUBLIC_APP_URL: `http://localhost:${WEB_PORT}`,
      },
    },
  ],
});
