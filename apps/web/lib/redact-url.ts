/**
 * URLs as telemetry may keep them (traces, Web Vitals): order tracking tokens
 * and OAuth codes are masked.
 */
const SECRET_QUERY_KEYS = ["token", "tokens", "code", "state", "vincular"];

/** `/pedido/<token>` and `/orders/<token>` keep their shape, not the token. */
export function redactUrl(url: string) {
  return url
    .replace(/\/(orders|pedido)\/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "/$1/:token")
    .replace(new RegExp(`([?&](?:${SECRET_QUERY_KEYS.join("|")})=)[^&#\\s]*`, "gi"), "$1redacted");
}
