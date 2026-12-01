/**
 * A phone's digits with Brazil's code, for `tel:` and WhatsApp links: stored
 * phones already carry it, typed ones may not. Null without a phone.
 */
export function phoneDigits(phone: string | null | undefined) {
  const digits = phone?.replace(/\D/g, "");
  return digits ? digits.replace(/^(?!55)/, "55") : null;
}

/** "Ligar": the phone's dialer. */
export const callHref = (digits: string) => `tel:+${digits}`;

/** A WhatsApp chat with the number, optionally with a message already written. */
export const whatsAppHref = (digits: string, text?: string) =>
  `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
