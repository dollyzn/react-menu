/**
 * A pick of a choice group, with the word of the item's name it replaces (if
 * any) or whether it goes at the end of the name.
 */
export type RenamingPick = {
  name: string
  replaces: string | null
  appends?: boolean
  /** The group's name ("Cortar ao meio?"). */
  group?: string | null
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** "Catupiry", "Catupiry e Cheddar", "Catupiry, Cheddar e Mussarela". */
function joinNames(names: string[]) {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0]
}

/**
 * The item's name on the staff screens: each choice group with a
 * `replacesInName` word puts its picks in that word's place ("Pastel de
 * Frango com Queijo" + Catupiry = "Pastel de Frango com Catupiry"; whole
 * words only, ignoring case), and the picks of groups that `appendsToName`
 * go at the end, in parentheses ("Pastel de Carne (Cortado ao meio)"). Null
 * when nothing changes (no such group, or the word isn't in the name).
 */
export function displayName(itemName: string, picks: RenamingPick[]): string | null {
  return renameItem(itemName, picks).displayName
}

/** Words that say nothing by themselves ("sem" and "com" do). */
const FILLERS = new Set([
  'a',
  'o',
  'as',
  'os',
  'ao',
  'aos',
  'de',
  'da',
  'do',
  'em',
  'no',
  'na',
  'e',
])

const wordsOf = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !FILLERS.has(word))

/** The same word, or two forms of it: the first 5 letters ("cortar", "cortado"). */
const sameWord = (a: string, b = '') =>
  a === b || (a.length > 4 && b.length > 4 && a.slice(0, 5) === b.slice(0, 5))

/**
 * Whether the pick alone says all its group does, by starting with the same
 * words: "Cortado ao meio" of "Cortar ao meio?", but not "Cebola" of
 * "Retirar", which at the end of the name would read as extra onion. In
 * doubt, no: the pick is listed.
 */
function saysGroup(pick: RenamingPick) {
  // A symbol may mean something ("🚫 Cebola"): only words and plain punctuation.
  if (!pick.group || !/^[\p{L}\p{N}\s?!.,:]+$/u.test(pick.group)) return false
  const group = wordsOf(pick.group)
  const said = wordsOf(pick.name)
  return group.length > 0 && group.every((word, index) => sameWord(word, said[index]))
}

/**
 * The name (`displayName`) and, per pick, whether it says it (`inName`): the
 * staff screens list the others. Not in it: a pick whose word isn't in the
 * item's name, one picked twice (the name says it once), and one at the end
 * that needs its group's name to be understood.
 */
export function renameItem(itemName: string, picks: RenamingPick[]) {
  const ruleOf = (pick: RenamingPick) =>
    pick.appends ? 'end' : `word:${pick.replaces?.trim().toLowerCase() ?? ''}`
  const byWord = new Map<string, { word: string; names: string[] }>()
  const appended: string[] = []
  for (const pick of picks) {
    if (pick.appends) {
      if (!appended.includes(pick.name)) appended.push(pick.name)
      continue
    }
    const word = pick.replaces?.trim()
    if (!word) continue
    const entry = byWord.get(ruleOf(pick)) ?? { word, names: [] }
    if (!entry.names.includes(pick.name)) entry.names.push(pick.name)
    byWord.set(ruleOf(pick), entry)
  }

  // Each word gives way to a mark, filled in at the end: a pick that reads
  // like another group's word is never replaced in turn.
  let name = itemName
  const placed = new Map<string, string>()
  for (const [rule, { word }] of byWord) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, 'iu')
    const mark = String.fromCharCode(0xe000 + placed.size)
    if (!pattern.test(name)) continue
    name = name.replace(pattern, mark)
    placed.set(rule, mark)
  }
  for (const [rule, mark] of placed) {
    name = name.replace(mark, () => joinNames(byWord.get(rule)!.names))
  }
  if (appended.length) name = `${name} (${joinNames(appended)})`

  const inName = picks.map((pick) => {
    const once =
      picks.filter((other) => other.name === pick.name && ruleOf(other) === ruleOf(pick)).length ===
      1
    return once && (pick.appends ? saysGroup(pick) : placed.has(ruleOf(pick)))
  })
  return { displayName: name === itemName ? null : name, inName }
}
