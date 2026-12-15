/**
 * Our message templates, created in each store's WABA (ADR 0025). A changed
 * text is a new name (`_vN`): Meta reviews every template, and an approved
 * one keeps working while its replacement waits. Old versions left in a
 * WABA are simply no longer used.
 *
 * Only the login code is a template: the order notices are free text sent
 * inside the window the customer's own message opened (`#whatsapp/notices`).
 * The notice templates of earlier versions stay in the WABAs, unused.
 */

export const TEMPLATES = {
  LOGIN_CODE: 'rm_codigo_acesso_v1',
} as const
export type TemplateName = (typeof TEMPLATES)[keyof typeof TEMPLATES]

export const TEMPLATE_LANGUAGE = 'pt_BR'

/** Minutes a login code is valid (also printed by the template's footer). */
export const LOGIN_CODE_MINUTES = 10

/**
 * The reply to "Entrar pelo WhatsApp": free text (the customer just wrote
 * to us, so no template), confirming the sign-in on the menu.
 */
export function loginReply(storeName: string) {
  return `Pronto! ✅ Pode voltar ao cardápio da ${storeName}: seus pedidos já aparecem lá. 😉`
}

/**
 * How the authentication template reads (its text is Meta's, in pt_BR, with
 * the security line and the expiry footer): the panel's preview.
 */
export const LOGIN_CODE_PREVIEW = [
  '*123456* é seu código de verificação. Para sua segurança, não compartilhe este código.',
  '',
  `Este código expira em ${LOGIN_CODE_MINUTES} minutos.`,
].join('\n')

export type TemplateDefinition = {
  name: TemplateName
  category: 'UTILITY' | 'AUTHENTICATION'
  /** What it is for, in the panel. */
  label: string
  /** Body of POST /<WABA_ID>/message_templates. */
  create: (frontendUrl: string) => Record<string, unknown>
}

export const TEMPLATE_DEFINITIONS: TemplateDefinition[] = [
  {
    name: TEMPLATES.LOGIN_CODE,
    category: 'AUTHENTICATION',
    label: 'Código de acesso',
    create: () => ({
      name: TEMPLATES.LOGIN_CODE,
      language: TEMPLATE_LANGUAGE,
      category: 'AUTHENTICATION',
      message_send_ttl_seconds: LOGIN_CODE_MINUTES * 60,
      components: [
        { type: 'BODY', add_security_recommendation: true },
        { type: 'FOOTER', code_expiration_minutes: LOGIN_CODE_MINUTES },
        {
          type: 'BUTTONS',
          buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copiar código' }],
        },
      ],
    }),
  },
]

/**
 * A parameter value as templates accept it: no line breaks or tabs, no more
 * than four spaces in a row, never empty.
 */
export function templateText(value: string, max = 60) {
  const clean = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
  const cut = clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean
  return cut || '-'
}

/** `components` of a send: named body parameters and the URL button's suffix. */
export function templateComponents(params: Record<string, string>, urlSuffix?: string) {
  const components: Record<string, unknown>[] = []
  const entries = Object.entries(params)
  if (entries.length > 0) {
    components.push({
      type: 'body',
      parameters: entries.map(([name, text]) => ({ type: 'text', parameter_name: name, text })),
    })
  }
  if (urlSuffix) {
    components.push({
      type: 'button',
      sub_type: 'url',
      index: '0',
      parameters: [{ type: 'text', text: urlSuffix }],
    })
  }
  return components
}

/** `components` of an authentication template: the code in the body and the copy button. */
export function codeComponents(code: string) {
  return [
    { type: 'body', parameters: [{ type: 'text', text: code }] },
    { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
  ]
}
