/**
 * The account's cache tags (one place, like `catalogTags`): the signed-in
 * person's sessions and authenticator app.
 */

/** Configurações > Sessões ativas. */
export const sessionsTag = { type: "AccountSession" as const, id: "LIST" };

/** Configurações > App autenticador (on/off, recovery codes left). */
export const twoFactorTag = { type: "TwoFactor" as const, id: "MINE" };
