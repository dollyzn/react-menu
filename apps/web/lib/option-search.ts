/** An option of an `OptionList`. */
export type ListOption = {
  id: string;
  /** What the search looks in; without it ("Selecionar todos"), the option is only there while nothing is typed. */
  text?: string;
  selected?: boolean;
  onSelect: () => void;
  content: React.ReactNode;
  className?: string;
};

export type ListOptionGroup = {
  id: string;
  heading?: React.ReactNode;
  options: ListOption[];
  /** Below the options: still loading, or an error. */
  note?: React.ReactNode;
};

/** Accents and case aside. */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim();
const compact = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");

/**
 * How well a text matches, the lower the better (null: it doesn't): it
 * starts with the search; every word typed starts one of its words, in any
 * order; every word is somewhere in it; or every word is there once spaces
 * and hyphens are left out ("gpt6 sol" finds "GPT-6.2 Sol").
 */
function matchRank(text: string, search: string) {
  const value = plain(text);
  const typed = plain(search);
  if (value.startsWith(typed)) return 0;
  const words = typed.split(/\s+/);
  const starts = value.split(/[^\p{L}\p{N}]+/u);
  if (words.every((word) => starts.some((start) => start.startsWith(word)))) return 1;
  if (words.every((word) => value.includes(word))) return 2;
  const joined = compact(value);
  const letters = words.map(compact).filter(Boolean);
  return letters.length > 0 && letters.every((word) => joined.includes(word)) ? 3 : null;
}

/** The groups for what was typed: the best matches first, in each group and between them. */
export function searchOptions(groups: ListOptionGroup[], search: string): ListOptionGroup[] {
  if (!search.trim()) return groups.filter((group) => group.options.length > 0 || group.note);
  return groups
    .map((group) => {
      const found = group.options
        .map((option) => ({ option, rank: option.text === undefined ? null : matchRank(option.text, search) }))
        .filter((match): match is { option: ListOption; rank: number } => match.rank !== null)
        .toSorted((a, b) => a.rank - b.rank);
      return { group: { ...group, options: found.map(({ option }) => option) }, best: found[0]?.rank ?? Infinity };
    })
    .filter(({ group }) => group.options.length > 0 || group.note)
    .toSorted((a, b) => (a.best === b.best ? 0 : a.best - b.best))
    .map(({ group }) => group);
}

/** The groups with an option kept first (it and its group), while it is there. */
export function keepFirst(groups: ListOptionGroup[], id: string): ListOptionGroup[] {
  const group = groups.find((candidate) => candidate.options.some((option) => option.id === id));
  if (!group) return groups;
  const options = group.options.toSorted((a, b) => Number(b.id === id) - Number(a.id === id));
  return [{ ...group, options }, ...groups.filter((candidate) => candidate !== group)];
}
