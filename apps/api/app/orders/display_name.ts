/**
 * A pick of a choice group, with the word of the item's name it replaces (if
 * any) or whether it goes at the end of the name.
 */
export type RenamingPick = { name: string; replaces: string | null; appends?: boolean }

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

/**
 * The name (`displayName`) and, per pick, whether it says it (`inName`): the
 * staff screens list the others. A pick whose word isn't in the item's name
 * isn't in it, and neither is one picked twice (the name says it once), so
 * nothing the kitchen has to know goes missing.
 */
export function renameItem(itemName: string, picks: RenamingPick[]) {
  const byWord = new Map<string, { word: string; names: string[] }>()
  const appended: string[] = []
  for (const pick of picks) {
    if (pick.appends) {
      if (!appended.includes(pick.name)) appended.push(pick.name)
      continue
    }
    const word = pick.replaces?.trim()
    if (!word) continue
    const entry = byWord.get(word.toLowerCase()) ?? { word, names: [] }
    if (!entry.names.includes(pick.name)) entry.names.push(pick.name)
    byWord.set(word.toLowerCase(), entry)
  }

  let name = itemName
  const replaced: string[] = []
  for (const [key, { word, names }] of byWord) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, 'iu')
    name = name.replace(pattern, () => {
      replaced.push(key)
      return joinNames(names)
    })
  }
  if (appended.length) name = `${name} (${joinNames(appended)})`

  const sameRule = (a: RenamingPick, b: RenamingPick) =>
    a.name === b.name && Boolean(a.appends) === Boolean(b.appends) && a.replaces === b.replaces
  const inName = picks.map((pick) => {
    const entered = pick.appends || replaced.includes(pick.replaces?.trim().toLowerCase() ?? '')
    // `includes`: another group's word may have replaced this pick in turn.
    return (
      entered &&
      name.includes(pick.name) &&
      picks.filter((other) => sameRule(pick, other)).length === 1
    )
  })
  return { displayName: name === itemName ? null : name, inName }
}
