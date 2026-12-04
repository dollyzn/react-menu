import type { PublicMenuCategory, PublicMenuItem } from "@react-menu/contracts";
import { normalizeSearch } from "@/utils/string";

/**
 * The customer menu's search: words in any order ("queijo pastel"), plural
 * or singular ("pastéis"), the start of a word while typing ("calab"), the
 * options an item offers ("catupiry"), and a few ways people ask:
 * "sem carne" / "vegetariano", "vegano", "doce", "salgado", "bebida", and
 * "sem <ingrediente>". Pure: the menu filters with it and says what it
 * understood (`understood`).
 */

/** Words that mean an animal in it (meats, poultry, cold cuts, seafood). */
const MEAT = [
  "carne", "frango", "galinha", "calabresa", "linguica", "presunto", "bacon", "peito de peru", "peru",
  "lombo", "costela", "file", "picanha", "cupim", "charque", "carne seca", "hamburguer", "salsicha",
  "salame", "pepperoni", "mortadela", "copa", "camarao", "peixe", "atum", "bacalhau", "sardinha",
  "siri", "kani", "frutos do mar", "salmao", "tilapia", "polvo", "lula", "pernil", "porco", "carne de sol",
  "bauru", "franbacon", "calafrango",
];
/** And what a vegan also leaves out. */
const ANIMAL = [
  ...MEAT, "queijo", "mussarela", "muçarela", "catupiry", "cheddar", "parmesao", "provolone", "gorgonzola",
  "requeijao", "cream cheese", "creme", "nata", "leite", "manteiga", "ovo", "mel", "chocolate", "brigadeiro",
  "doce de leite", "leite condensado", "nutella", "beijinho",
];
/** Words of something sweet. */
const SWEET = [
  "doce", "chocolate", "nutella", "brigadeiro", "beijinho", "doce de leite", "leite condensado", "banana",
  "goiabada", "romeu e julieta", "morango", "coco", "prestigio", "ovomaltine", "acucar", "canela", "sorvete",
  "avela", "pacoca", "sobremesa", "churros",
];
/** Words of a drink. */
const DRINK = [
  "bebida", "refrigerante", "refri", "coca", "guarana", "fanta", "sprite", "suco", "agua", "cha",
  "cerveja", "chopp", "caldo de cana", "garapa", "lata", "garrafa",
];

type Concept = {
  /** What the customer may type (normalized, whole phrase). */
  asks: string[];
  /** Said back above the results. */
  label: string;
  keep: (text: string, categoryText: string) => boolean;
};

const has = (text: string, words: string[]) => words.some((word) => containsWord(text, word));
/** A drink (its category, or its own words): left out of "sem carne"/"vegano", which ask for food. */
const isDrink = (text: string, category: string) => has(category, ["bebida"]) || has(text, DRINK);

const CONCEPTS: Concept[] = [
  {
    asks: ["vegano", "vegana", "veganos", "veganas", "vegan"],
    label: "Opções veganas",
    keep: (text, category) => !isDrink(text, category) && !has(text, ANIMAL),
  },
  {
    asks: ["sem carne", "vegetariano", "vegetariana", "vegetarianos", "vegetarianas", "veggie", "vegetal"],
    label: "Sem carne, frango, embutidos ou frutos do mar",
    keep: (text, category) => !isDrink(text, category) && !has(text, MEAT),
  },
  {
    asks: ["doce", "doces", "sobremesa", "sobremesas", "algo doce"],
    label: "Doces",
    keep: (text, category) => has(category, ["doce", "sobremesa"]) || (has(text, SWEET) && !has(text, MEAT)),
  },
  {
    asks: ["salgado", "salgados", "salgada", "salgadas"],
    label: "Salgados",
    keep: (text, category) => !has(category, ["doce", "sobremesa", "bebida"]) && !has(text, SWEET) && !has(text, DRINK),
  },
  {
    asks: ["bebida", "bebidas", "beber", "refrigerante", "refrigerantes", "refri", "gelado", "gelada"],
    label: "Bebidas",
    keep: (text, category) => isDrink(text, category),
  },
];

/** Little words that don't narrow anything ("pastel de queijo" = "pastel queijo"). */
const STOP = new Set(["de", "da", "do", "das", "dos", "com", "e", "o", "a", "os", "as", "um", "uma", "no", "na", "em", "pra", "para", "quero"]);

/** Plural to singular, close enough for a menu: pastéis → pastel, opções → opcao, queijos → queijo. */
function stem(word: string) {
  if (word.length <= 3) return word;
  if (word.endsWith("eis")) return `${word.slice(0, -3)}el`;
  if (word.endsWith("ais")) return `${word.slice(0, -3)}al`;
  if (word.endsWith("oes") || word.endsWith("aes")) return `${word.slice(0, -3)}ao`;
  if (word.endsWith("ns")) return `${word.slice(0, -2)}m`;
  if (word.endsWith("res") || word.endsWith("zes")) return word.slice(0, -2);
  if (word.endsWith("s")) return word.slice(0, -1);
  return word;
}

const words = (text: string) => text.split(/[^a-z0-9]+/).filter(Boolean).map(stem);

/** A whole word or phrase of `text` (both normalized), singular or plural. */
function containsWord(text: string, phrase: string) {
  const target = words(normalizeSearch(phrase));
  const source = words(text);
  if (target.length === 0) return false;
  return source.some((_, start) => target.every((word, offset) => source[start + offset] === word));
}

/** The item's own words (name, description, category): what words, "sem …" and the concepts read first. */
const ownText = (item: PublicMenuItem, category: PublicMenuCategory) =>
  normalizeSearch(`${item.name} ${item.description ?? ""} ${category.name}`);

/** Everything a typed word may find: its own words and the options it offers. */
const fullText = (item: PublicMenuItem, category: PublicMenuCategory) =>
  normalizeSearch(
    [
      item.name,
      item.description ?? "",
      category.name,
      ...item.addons.map((addon) => addon.name),
      ...item.optionGroups.flatMap((group) => group.options.map((option) => option.name)),
    ].join(" ")
  );

export type MenuQuery = {
  /** Phrases the customer asked for (concepts), each checked on the item's own words. */
  concepts: Concept[];
  /** "sem cebola": left out when the item's own words have it (normalized). */
  without: string[];
  /** The same, as typed ("sem açúcar"), for the line above the results. */
  withoutLabels: string[];
  /** The rest, as typed (normalized): each must start a word of the item or its options. */
  terms: string[];
  /** "sem" phrases some item says of itself ("sem açúcar", "sem gás"): only those are kept. */
  declared?: Set<string>;
};

/** Words that end a "sem …" phrase. */
const BREAKS = new Set(["sem", "com", "e", "ou"]);

/** Reads what was typed: concepts first (longest phrase wins), then "sem X", then words. */
export function parseMenuQuery(query: string): MenuQuery {
  // Each word as typed (for labels) and normalized (to compare).
  let tokens = query
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .map((raw) => ({ raw, word: normalizeSearch(raw) }))
    .filter((token) => token.word);
  const concepts: Concept[] = [];
  const asks = CONCEPTS.flatMap((concept) => concept.asks.map((ask) => ({ ask: ask.split(" "), concept }))).sort(
    (a, b) => b.ask.length - a.ask.length
  );
  for (const { ask, concept } of asks) {
    const at = tokens.findIndex((_, start) => ask.every((word, offset) => tokens[start + offset]?.word === word));
    if (at < 0) continue;
    tokens = [...tokens.slice(0, at), ...tokens.slice(at + ask.length)];
    if (!concepts.includes(concept)) concepts.push(concept);
  }
  const without: string[] = [];
  const withoutLabels: string[] = [];
  const terms: string[] = [];
  for (let index = 0; index < tokens.length; index++) {
    if (tokens[index].word !== "sem") {
      if (!STOP.has(tokens[index].word)) terms.push(tokens[index].word);
      continue;
    }
    // "sem cebola", "sem molho de tomate": up to the next "sem"/"com"/"e", at most three words.
    const phrase: typeof tokens = [];
    while (index + 1 < tokens.length && !BREAKS.has(tokens[index + 1].word) && phrase.length < 3) {
      index++;
      phrase.push(tokens[index]);
    }
    const words = phrase.filter((token) => !STOP.has(token.word));
    if (words.length === 0) continue;
    without.push(words.map((token) => token.word).join(" "));
    withoutLabels.push(phrase.map((token) => token.raw).join(" "));
  }
  return { concepts, without, withoutLabels, terms };
}

/** Whether a word typed (maybe still being typed) starts a word of `text`, or is its plural/singular. */
function startsWord(text: string, term: string) {
  const stemmed = stem(term);
  return text
    .split(/[^a-z0-9]+/)
    .some((word) => word && (word.startsWith(term) || stem(word) === stemmed || stem(word).startsWith(stemmed)));
}

/**
 * The item fits the concepts and the "sem …", and every typed word starts a
 * word of its own text, or (`options`) of the options it offers too.
 */
export function matchesItem(parsed: MenuQuery, item: PublicMenuItem, category: PublicMenuCategory, options = false) {
  const own = ownText(item, category);
  const categoryText = normalizeSearch(category.name);
  if (!parsed.concepts.every((concept) => concept.keep(own, categoryText))) return false;
  const lacks = (phrase: string) =>
    parsed.declared?.has(phrase) ? containsWord(own, `sem ${phrase}`) : !containsWord(own, phrase) || containsWord(own, `sem ${phrase}`);
  if (!parsed.without.every(lacks)) return false;
  const text = options ? fullText(item, category) : own;
  return parsed.terms.every((term) => startsWord(text, term));
}

/** "Sem carne…", "Sem cebola": what the search understood, for the line above the results. */
export function understood(parsed: MenuQuery) {
  return [...parsed.concepts.map((concept) => concept.label), ...parsed.withoutLabels.map((phrase) => `Sem ${phrase}`)];
}

const filterMenu = (categories: PublicMenuCategory[], keep: (item: PublicMenuItem, category: PublicMenuCategory) => boolean) =>
  categories
    .map((category) => ({ ...category, items: category.items.filter((item) => keep(item, category)) }))
    .filter((category) => category.items.length > 0);

/**
 * The menu's categories with only the items that match (categories left
 * empty go). The items' own words first: "carne" finds the meat pastries, not
 * every one that offers meat as an extra filling. Only when that finds
 * nothing do the options count ("catupiry": the pastries that offer it).
 * "sem X" that some items say of themselves ("Coca-Cola Zero … sem açúcar",
 * "Água sem gás") keeps just those; otherwise it leaves out what has X.
 */
export function searchMenu(categories: PublicMenuCategory[], query: string) {
  const items = categories.flatMap((category) => category.items.map((item) => ownText(item, category)));
  const parsed = parseMenuQuery(query);
  parsed.declared = new Set(
    parsed.without.filter((phrase) => items.some((text) => containsWord(text, `sem ${phrase}`)))
  );
  let results = filterMenu(categories, (item, category) => matchesItem(parsed, item, category));
  if (results.length === 0 && parsed.terms.length > 0) {
    results = filterMenu(categories, (item, category) => matchesItem(parsed, item, category, true));
  }
  return { categories: results, understood: understood(parsed) };
}
