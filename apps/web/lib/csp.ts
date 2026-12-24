/**
 * The web's Content-Security-Policy (sent as Report-Only first: violations
 * go to /csp-report and nothing is blocked). Scripts need this request's
 * nonce ('strict-dynamic' lets them load what they load: the Mercado Pago
 * Brick, Firebase, Facebook's SDK for WhatsApp's Embedded Signup). Styles stay 'unsafe-inline' (Next, Tailwind and the UI
 * libraries inject inline styles). Images come from anywhere over HTTPS
 * (item photos, DiceBear avatars, card brands); frames too, since 3-D Secure
 * opens the card issuer's own page.
 */
/** The Reporting-Endpoints name the policy's `report-to` uses. */
export const CSP_REPORT_GROUP = "csp-endpoint";

/** The `Reporting-Endpoints` header that goes with the policy. */
export const REPORTING_ENDPOINTS = `${CSP_REPORT_GROUP}="/csp-report"`;

export function contentSecurityPolicy(nonce: string, options: { dev: boolean; apiOrigin: string | null }) {
  const api = options.apiOrigin ? ` ${options.apiOrigin}` : "";
  const directives = [
    "default-src 'self'",
    // 'report-sample': a report carries the first characters of what was blocked.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'report-sample'${options.dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:" + (options.dev ? " http:" : ""),
    "font-src 'self' data: https:",
    // Customers' WhatsApp audios (Conversas) come from the API.
    `media-src 'self' blob:${api}`,
    // The API (SSE included), Mercado Pago, Firebase push, Facebook's SDK
    // (WhatsApp Embedded Signup, store page), dev hot reload.
    `connect-src 'self'${api} https://*.mercadopago.com https://*.mercadolibre.com https://*.mlstatic.com https://*.googleapis.com https://*.facebook.com https://*.facebook.net${options.dev ? " ws: http:" : ""}`,
    "frame-src 'self' https:",
    // Some libraries start workers from blob: URLs (order and settings pages).
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https:",
    "frame-ancestors 'none'",
    // Reporting API (Chrome, Edge) through the Reporting-Endpoints header;
    // report-uri for the browsers without it (Firefox, Safari), which Chrome
    // ignores once report-to is there.
    `report-to ${CSP_REPORT_GROUP}`,
    "report-uri /csp-report",
  ];
  return directives.join("; ");
}

/** A fresh nonce per request (base64 of 16 random bytes). */
export function cspNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
