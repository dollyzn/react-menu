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
    /\b(meu pedido|meus pedidos|cade (o )?(meu )?pedido|status|acompanhar|pedido (numero |num |n[or\u00ba\u00b0]?\.? ?|#)?\d+|ja (esta|ta) pronto)\b/,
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
  for (const [intent, pattern] of RULES) {
    if (pattern.test(plain)) return intent
    // After asking for a person: "me avisa quando ficar pronto" is about their order.
    if (intent === 'human' && asksForNotice(text)) return 'orders'
  }
  return null
}

/**
 * Words that say no, stop, or ask for another change ("não precisa me
 * avisar", "não quero acompanhar, quero cancelar"): never a request to
 * follow an order.
 */
const DECLINING = new Set([
  'nao',
  'parar',
  'pare',
  'sair',
  'cancelar',
  'cancela',
  'cancele',
  'cancelamento',
  'desistir',
  'desisti',
  'trocar',
  'troca',
  'mudar',
  'alterar',
  'tirar',
])

/** Lowercase words without accents or punctuation. */
function wordsOf(text: string) {
  return normalize(text)
    .replace(/[^a-z0-9\u00ba\u00b0#]+/g, ' ')
    .trim()
}

/** A message that says no or asks for another change (see `DECLINING`). */
export function declines(text: string) {
  return wordsOf(text)
    .split(' ')
    .some((word) => DECLINING.has(word))
}

const NOTICE = [
  // "me avisa quando ficar pronto", "avisa assim que estiver pronto", "me chama quando sair"
  /\b(me )?(avis(a|e|ar)|fala|chama|manda (uma )?mensagem)( me)? (quando|qnd|qdo|assim que) (ficar|estiver|tiver|sair|for) (pronto|pronta|pronto o pedido)\b/,
  /\bme avis(a|e|ar) (do|sobre o|quando o) pedido\b/,
  // A short ask on its own after talking about the order: "Ok! Você me avisa por favor?"
  /^(ok |beleza |blz |certo |ta |show |entao |e )?(voce |vc )?(pode |consegue )?me avis(a|e|ar)( por favor| pfv| pf| ta| entao| ai)?$/,
]

/**
 * The customer asks to be told when their order is ready (ADR 0025's notice),
 * not something else ("me fala quando abre") and not saying no to it.
 */
export function asksForNotice(text: string) {
  const plain = wordsOf(text)
  return !declines(text) && NOTICE.some((pattern) => pattern.test(plain))
}

/** "Pedido #70", "pedido nº 12", "pedido número 7": they name an order (not "pedido de 2 pastéis"). */
export function namesOrder(text: string) {
  return (
    !declines(text) && /\bpedido (numero |num |n[or\u00ba\u00b0]? ?|# ?)?\d+/.test(wordsOf(text))
  )
}

/** Asking for a person, in any mode: the bot steps aside without asking the AI. */
export function asksForPerson(text: string) {
  return ruleIntent(text) === 'human'
}
