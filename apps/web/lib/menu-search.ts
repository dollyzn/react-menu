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
  /** A diet: read from what the descriptions say, so the menu adds "confirme com a loja". */
  diet?: boolean;
  keep: (text: string, categoryText: string) => boolean;
};

const has = (text: string, words: string[]) => words.some((word) => containsWord(text, word));
/** A drink (its category, or its own words): left out of "sem carne"/"vegano", which ask for food. */
const isDrink = (text: string, category: string) => has(category, ["bebida"]) || has(text, DRINK);

const CONCEPTS: Concept[] = [
  {
    asks: ["vegano", "vegana", "veganos", "veganas", "vegan"],
    label: "Opções veganas",
    diet: true,
    keep: (text, category) => !isDrink(text, category) && !has(text, ANIMAL),
  },
  {
    asks: ["sem carne", "vegetariano", "vegetariana", "vegetarianos", "vegetarianas", "veggie", "vegetal"],
    label: "Sem carne, frango, embutidos ou frutos do mar",
    diet: true,
    keep: (text, category) => !isDrink(text, category) && !has(text, MEAT),
  },
  {
    asks: ["doce", "doces", "sobremesa", "sobremesas", "algo doce"],
    label: "Doces",
    keep: (text, category) =>
      has(category, ["doce", "sobremesa"]) || (!isDrink(text, category) && has(text, SWEET) && !has(text, MEAT)),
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
const STOP = new Set([
  "de", "da", "do", "das", "dos", "com", "e", "ou", "o", "a", "os", "as", "um", "uma", "no", "na", "em", "pra",
  "para", "quero",
]);

/** Words that only look plural: "mais" isn't "mal", "três" isn't "tr". */
const NOT_PLURAL = new Set(["mais", "tres", "gas", "ananas", "simples", "pires", "lapis", "atras", "depois", "pais", "jamais"]);

/**
 * What a menu says an item lacks when it lacks it ("Coca-Cola Zero … sem
 * açúcar", "Água sem gás"): asking "sem" one of these keeps only the items
 * that say so. Any other "sem X" leaves out what has X ("sem cebola").
 */
const SAID_WHEN_LACKING = new Set(["acucar", "gas", "gluten", "lactose", "alcool"]);

/** What menus don't say: "sem glúten" can't be answered from the descriptions. */
const NOT_LISTED = new Set(["gluten", "lactose"]);

/** Plural to singular, close enough for a menu: pastéis → pastel, opções → opcao, queijos → queijo. */
function stem(word: string) {
  if (word.length <= 3 || NOT_PLURAL.has(word)) return word;
  if (word.endsWith("eis")) return `${word.slice(0, -3)}el`;
  if (word.endsWith("ais")) return `${word.slice(0, -3)}al`;
  if (word.endsWith("oes") || word.endsWith("aes")) return `${word.slice(0, -3)}ao`;
  if (word.endsWith("ns")) return `${word.slice(0, -2)}m`;
  if (word.endsWith("res") || word.endsWith("zes")) return word.slice(0, -2);
  if (word.endsWith("s")) return word.slice(0, -1);
  return word;
}

const words = (text: string) => text.split(/[^a-z0-9]+/).filter(Boolean).map(stem);

/** Read once, kept for the next keystrokes (the menu's texts and the word lists don't change while typing). */
function cached<T>(cache: Map<string, T>, key: string, make: () => T) {
  let value = cache.get(key);
  if (value === undefined) {
    if (cache.size > 5000) cache.clear();
    value = make();
    cache.set(key, value);
  }
  return value;
}
const clauseCache = new Map<string, string[][]>();
const phraseCache = new Map<string, string[]>();

/** A whole word or phrase of `text` (both normalized), singular or plural, inside one field or clause. */
function containsWord(text: string, phrase: string) {
  const target = cached(phraseCache, phrase, () => words(normalizeSearch(phrase)));
  if (target.length === 0) return false;
  // "…e cebola" + "Pastéis" (the next field) is not "cebola pastel".
  const clauses = cached(clauseCache, text, () => text.split(/[\n.,;:!?()/|]+/).map(words));
  return clauses.some((source) =>
    source.some((_, start) => target.every((word, offset) => source[start + offset] === word))
  );
}

/** Without what the text says it lacks: "sem açúcar" is not sugar ("doce"), "sem carne" not meat. */
const lacking = (text: string) => text.replace(/\bsem [a-z0-9]+/g, " ");

/** The item's own words (name, description, category): what words, "sem …" and the concepts read first. */
const ownText = (item: PublicMenuItem, category: PublicMenuCategory) =>
  normalizeSearch(`${item.name}\n${item.description ?? ""}\n${category.name}`);

/** Everything a typed word may find: its own words and the options it offers. */
const fullText = (item: PublicMenuItem, category: PublicMenuCategory) =>
  normalizeSearch(
    [
      item.name,
      item.description ?? "",
      category.name,
      ...item.addons.map((addon) => addon.name),
      ...item.optionGroups.flatMap((group) => group.options.map((option) => option.name)),
    ].join("\n")
  );

export type MenuQuery = {
  /** Phrases the customer asked for (concepts), each checked on the item's own words. */
  concepts: Concept[];
  /** "sem cebola": left out when the item's own words have it (normalized). */
  without: string[];
  /** The same, as typed ("sem açúcar"), for the line above the results. */
  withoutLabels: string[];
  /** The rest (normalized): each group must have a word that starts a word of the item; "carne ou frango" is one group. */
  terms: string[][];
  /** "sem" phrases of `SAID_WHEN_LACKING` some item says of itself ("sem açúcar", "sem gás"): only those are kept. */
  declared?: Set<string>;
};

/** Words that end a "sem …" phrase. */
const BREAKS = new Set(["sem", "com", "e", "ou"]);

type Token = { raw: string; word: string };

/** The concepts' phrases, stemmed, longest first (read once). */
const ASKS = CONCEPTS.flatMap((concept) =>
  concept.asks.map((ask) => ({ ask: ask.split(" ").map(stem), concept }))
).sort((a, b) => b.ask.length - a.ask.length);

/**
 * Reads what was typed, left to right. "sem" takes the longest phrase the
 * menu has ("sem carne seca", "sem molho de tomate"), else the "sem carne"
 * concept, else one word ("sem cebola pastel": cebola, and pastel is a
 * word to find). Concepts anywhere ("vegano", "algo doce"). "ou" joins the
 * words on its sides ("carne ou frango"). `inMenu` says whether a phrase
 * appears in the menu (none: every "sem" takes one word).
 */
export function parseMenuQuery(query: string, inMenu: (phrase: string) => boolean = () => false): MenuQuery {
  // Each word as typed (for labels) and normalized (to compare).
  const tokens: Token[] = query
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .map((raw) => ({ raw, word: normalizeSearch(raw) }))
    .filter((token) => token.word);
  // Singular or plural: "sem carnes" is "sem carne".
  const conceptAt = (at: number) =>
    ASKS.find(({ ask }) => ask.every((word, offset) => tokens[at + offset] && stem(tokens[at + offset].word) === word));

  const parsed: MenuQuery = { concepts: [], without: [], withoutLabels: [], terms: [] };
  const addConcept = (concept: Concept) => {
    if (!parsed.concepts.includes(concept)) parsed.concepts.push(concept);
  };
  let orNext = false;
  for (let index = 0; index < tokens.length; index++) {
    const { word } = tokens[index];
    if (word === "ou") {
      orNext = parsed.terms.length > 0;
      continue;
    }
    if (word === "sem") {
      let first = index + 1;
      while (first < tokens.length && STOP.has(tokens[first].word) && !BREAKS.has(tokens[first].word)) first++;
      let last = first;
      while (last < tokens.length && last - first < 3 && !BREAKS.has(tokens[last].word)) last++;
      // The longest phrase the menu has, of two or three words, not ending in "de"…
      let phrase: Token[] = [];
      for (let size = last - first; size >= 2 && phrase.length === 0; size--) {
        const candidate = tokens.slice(first, first + size);
        if (!STOP.has(candidate.at(-1)!.word) && inMenu(candidate.map((token) => token.word).join(" "))) phrase = candidate;
      }
      // "ou" joins plain words only: a concept or a "sem" in between ends it.
      orNext = false;
      const concept = phrase.length === 0 ? conceptAt(index) : undefined;
      if (concept) {
        addConcept(concept.concept);
        index += concept.ask.length - 1;
        continue;
      }
      // …else one word.
      if (phrase.length === 0 && first < tokens.length && !BREAKS.has(tokens[first].word)) phrase = [tokens[first]];
      if (phrase.length === 0) continue;
      const without = phrase.map((token) => token.word).join(" ");
      // Said twice, kept once.
      if (!parsed.without.includes(without)) {
        parsed.without.push(without);
        parsed.withoutLabels.push(phrase.map((token) => token.raw).join(" "));
      }
      index = first + phrase.length - 1;
      continue;
    }
    const concept = conceptAt(index);
    if (concept) {
      orNext = false;
      addConcept(concept.concept);
      index += concept.ask.length - 1;
      continue;
    }
    if (STOP.has(word)) continue;
    if (orNext) parsed.terms.at(-1)!.push(word);
    else parsed.terms.push([word]);
    orNext = false;
  }
  return parsed;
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
  if (!parsed.concepts.every((concept) => concept.keep(lacking(own), categoryText))) return false;
  const lacks = (phrase: string) =>
    parsed.declared?.has(phrase) ? containsWord(own, `sem ${phrase}`) : !containsWord(own, phrase) || containsWord(own, `sem ${phrase}`);
  if (!parsed.without.every(lacks)) return false;
  const text = options ? fullText(item, category) : own;
  return parsed.terms.every((group) => group.some((term) => startsWord(text, term)));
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
 * "sem açúcar"/"sem gás"… (`SAID_WHEN_LACKING`) that some items say of
 * themselves keeps just those ("Coca-Cola Zero … sem açúcar"); any other
 * "sem X" leaves out what has X.
 * "sem glúten"/"sem lactose" that no item states filter nothing: `unknown`
 * says the menu doesn't tell. `caveat`: a diet or a "sem", read only from
 * what the descriptions say.
 */
export function searchMenu(categories: PublicMenuCategory[], query: string) {
  const own = categories.flatMap((category) => category.items.map((item) => ownText(item, category)));
  const full = categories.flatMap((category) => category.items.map((item) => fullText(item, category)));
  const parsed = parseMenuQuery(query, (phrase) => full.some((text) => containsWord(text, phrase)));
  const declaredBySome = (phrase: string) => own.some((text) => containsWord(text, `sem ${phrase}`));
  parsed.declared = new Set(parsed.without.filter((phrase) => SAID_WHEN_LACKING.has(phrase) && declaredBySome(phrase)));
  // Not stated anywhere: no filter, and the line says so.
  const unknown = parsed.withoutLabels.filter((_, at) => NOT_LISTED.has(parsed.without[at]) && !parsed.declared!.has(parsed.without[at]));
  const keep = parsed.without.map((phrase) => !NOT_LISTED.has(phrase) || parsed.declared!.has(phrase));
  parsed.without = parsed.without.filter((_, at) => keep[at]);
  parsed.withoutLabels = parsed.withoutLabels.filter((_, at) => keep[at]);

  let results = filterMenu(categories, (item, category) => matchesItem(parsed, item, category));
  if (results.length === 0 && parsed.terms.length > 0) {
    results = filterMenu(categories, (item, category) => matchesItem(parsed, item, category, true));
  }
  return {
    categories: results,
    understood: understood(parsed),
    unknown: unknown.map((phrase) => `Sem ${phrase}`),
    caveat: parsed.concepts.some((concept) => concept.diet) || parsed.without.length > 0 || unknown.length > 0,
  };
}
