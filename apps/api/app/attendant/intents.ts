/**
 * What a customer's message asks, without the AI (ADR 0030), pure: our
 * buttons by id, and keywords for the attendant without the AI.
 * Unit-tested in `tests/unit/whatsapp_attendant_rules.spec.ts`.
 */

export type PayChoice = 'pix' | 'card' | 'counter'

/** Our buttons' ids (`button_reply.id` / `list_reply.id`), at most 256 characters. */
export type Button =
  | { kind: 'menu' }
  | { kind: 'orders' }
  | { kind: 'hours' }
  | { kind: 'human' }
  | { kind: 'confirm'; version: number }
  | { kind: 'edit'; version: number }
  | { kind: 'cancel'; version: number }
  | { kind: 'pay'; method: PayChoice; version: number }
  | { kind: 'category'; id: number }

export const buttonId = {
  menu: () => 'menu',
  orders: () => 'orders',
  hours: () => 'hours',
  human: () => 'human',
  confirm: (version: number) => `confirm:${version}`,
  edit: (version: number) => `edit:${version}`,
  cancel: (version: number) => `cancel:${version}`,
  pay: (method: PayChoice, version: number) => `pay:${method}:${version}`,
  /** A category of the menu, from its list: its items. */
  category: (id: number) => `cat:${id}`,
  /** A quick reply the AI suggested: its title is read as the customer's words. */
  say: (index: number) => `say:${index}`,
}

const VERSIONED = /^(confirm|edit|cancel):(\d{1,9})$/
const PAY = /^pay:(pix|card|counter):(\d{1,9})$/
const CATEGORY = /^cat:(\d{1,9})$/

/** One of our buttons, or null (someone else's id, or made up). */
export function parseButton(id: string | null | undefined): Button | null {
  if (!id) return null
  if (id === 'menu' || id === 'orders' || id === 'hours' || id === 'human') return { kind: id }
  const versioned = VERSIONED.exec(id)
  if (versioned) {
    return { kind: versioned[1] as 'confirm' | 'edit' | 'cancel', version: Number(versioned[2]) }
  }
  const pay = PAY.exec(id)
  if (pay) return { kind: 'pay', method: pay[1] as PayChoice, version: Number(pay[2]) }
  const category = CATEGORY.exec(id)
  if (category) return { kind: 'category', id: Number(category[1]) }
  return null
}

/** Lowercase, no accents, single spaces. */
export function normalize(text: string) {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

export type RuleIntent = 'menu' | 'orders' | 'hours' | 'human' | 'wait' | 'greeting'

const RULES: [RuleIntent, RegExp][] = [
  // A person first: "quero falar com um atendente sobre meu pedido" is for a person.
  [
    'human',
    // Not a bare "pessoa": "pastel para 2 pessoas" is an order.
    /\b(atendentes?|atendimento humano|ser humano|pessoa de verdade|falar com (um |uma |o |a )?(alguem|voce|voces|pessoa|humano|atendente|gerente|dono|dona|loja|responsavel)|chama(r)? (o |a )?(gerente|dono|dona|responsavel))\b/,
  ],
  [
    'orders',
    // Also "Pedido #70 agora!" (they just placed it) and "me avisa quando ficar pronto?".
    /\b(meu pedido|meus pedidos|cade (o )?(meu )?pedido|status|acompanhar|pedido (de )?(numero |num |n[or\u00ba\u00b0]?\.? ?|#)?\d+|ja (esta|ta) pronto|me avis(a|e|em|ar)|avisa(r)? (quando|qnd|qdo)|me (fala|chama|manda mensagem) quando|quando (ficar|estiver|tiver) pronto)\b/,
  ],
  ['wait', /\b(quanto tempo|demora|demorando|tempo de espera|fica pronto|previsao)\b/],
  [
    'hours',
    /\b(horarios?|abert[oa]s?|abre|abrem|fecha|fecham|funcionamento|funciona|endereco|onde fica)\b/,
  ],
  [
    'menu',
    /\b(cardapio|menu|catalogo|precos?|sabores|o que (tem|voces tem)|quero pedir|fazer (um )?pedido|pedir)\b/,
  ],
  ['greeting', /^(oi+|ola|opa|eai|e ai|bom dia|boa tarde|boa noite|boa|hey|hello|hi)\b/],
]

/** The first rule a message matches, or null (the welcome answers it). */
export function ruleIntent(text: string): RuleIntent | null {
  const plain = normalize(text)
  if (!plain) return null
  for (const [intent, pattern] of RULES) if (pattern.test(plain)) return intent
  return null
}

/** Asking for a person, in any mode: the bot steps aside without asking the AI. */
export function asksForPerson(text: string) {
  return ruleIntent(text) === 'human'
}
