/**
 * A LIKE/ILIKE pattern that finds `text` anywhere, with its own `%`, `_`
 * and `\` matching themselves (Postgres' default escape is the backslash).
 */
export function containing(text: string) {
  return `%${escapeLike(text)}%`
}

/** A LIKE pattern for values that start with `text` (its `%`, `_` and `\` are text). */
export function startingWith(text: string) {
  return `${escapeLike(text)}%`
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (char) => `\\${char}`)

/**
 * `column` equal to `value`, ignoring case: for lookups that must find one
 * row (an e-mail, a name). Never ILIKE without `containing`: there `_` and
 * `%` are wildcards, and "j_doe@x" would find "jxdoe@x".
 */
export const sameText = (column: string, value: string) =>
  // `??`: the column is bound as an identifier (quoted by Knex), never pasted.
  ['lower(??) = lower(?)', [column, value]] as [string, string[]]

const ACCENTED = 'áàâãäéèêëíìîïóòôõöúùûüç'
const PLAIN = 'aaaaaeeeeiiiiooooouuuuc'
/** Lowercase, without Portuguese accents: how names are compared in a search. */
export const foldAccents = (text: string) =>
  [...text.toLowerCase()].map((char) => PLAIN[ACCENTED.indexOf(char)] ?? char).join('')

/**
 * `column` containing `text`, ignoring case and Portuguese accents: people
 * type "marcia" to find "Márcia". For `whereRaw`.
 */
export const containingName = (column: string, text: string) =>
  [
    `translate(lower(??), '${ACCENTED}', '${PLAIN}') like ?`,
    [column, containing(foldAccents(text))],
  ] as [string, string[]]
