export type ListCard = {
  id: string;
  name: string;
  subtitle: string;
  externalId: number;
  playableFamily: string;
};

type Family = { id: string; title: string; printings: number; aliases: string[] };
type Issue = { line: number; input: string; reason: "unknown" | "ambiguous"; suggestions: string[] };

export function playableCatalog(cards: ListCard[]) {
  // Prefer the earliest catalog printing over supplemental event promos.
  const ordered = [...cards].sort((a, b) =>
    Number(a.externalId <= 0) - Number(b.externalId <= 0) ||
    a.externalId - b.externalId || a.id.localeCompare(b.id));
  const catalog = new Map<string, Family>();
  for (const card of ordered) {
    const title = [card.name.trim(), card.subtitle.trim()].filter(Boolean).join(" - ");
    const family = catalog.get(card.playableFamily);
    if (!family) {
      catalog.set(card.playableFamily, { id: card.id, title, printings: 1, aliases: [title] });
    } else {
      family.printings++;
      if (!family.aliases.includes(title)) family.aliases.push(title);
    }
  }
  return catalog;
}

function key(text: string) {
  return text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

type Index = Map<string, Set<string>>;

function indexTitle(index: Index, title: string, family: string) {
  const normalized = key(title);
  if (!normalized) return;
  const entries = index.get(normalized) ?? new Set<string>();
  entries.add(family);
  index.set(normalized, entries);
}

function letterPairs(text: string) {
  const pairs = new Set<string>();
  for (let i = 1; i < text.length; i++) pairs.add(text.slice(i - 1, i + 1));
  return pairs;
}

// Rank suggestions by shared adjacent letter pairs. Never apply these matches.
function suggest(input: string, titles: Index) {
  if (input.length < 3 || input.length > 80) return [];
  const pairs = letterPairs(input);
  const scores = new Map<string, number>();
  for (const [title, families] of titles) {
    let score = 1;
    if (!title.startsWith(input)) {
      const candidate = letterPairs(title);
      let shared = 0;
      for (const pair of candidate) if (pairs.has(pair)) shared++;
      score = (2 * shared) / (candidate.size + pairs.size);
    }
    if (score < 0.6) continue;
    for (const family of families) scores.set(family, Math.max(score, scores.get(family) ?? 0));
  }
  return [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)!).slice(0, 3);
}

export function matchPlayableList(text: string, catalog: ReturnType<typeof playableCatalog>) {
  const titles: Index = new Map();
  const names: Index = new Map();
  for (const [family, { aliases }] of catalog) {
    for (const title of aliases) {
      indexTitle(titles, title, family);
      if (title.includes(" - ")) indexTitle(names, title.split(" - ")[0], family);
    }
  }

  const families = new Set<string>();
  const issues: Issue[] = [];
  const suggestions = new Map<string, string[]>();
  let duplicates = 0;
  for (const [i, raw] of text.split(/\r\n?|\n/).entries()) {
    const input = raw.trim();
    if (!input) continue;
    // A leading number can belong to the title, e.g. "99 Puppies" or "4*Town".
    let lookup = key(input);
    if (!titles.has(lookup)) {
      const quantity = /^(\d+)(?:[x×]\s*|\s+[x×]\s+|\s+)/i.exec(input);
      if (quantity) lookup = Number(quantity[1]) > 0 ? key(input.slice(quantity[0].length)) : "";
    }
    const matches = titles.get(lookup);
    if (matches?.size === 1) {
      const [family] = matches;
      if (families.has(family)) duplicates++;
      families.add(family);
      continue;
    }

    const candidates = matches ?? names.get(lookup);
    if (!suggestions.has(lookup) && suggestions.size < 20) {
      const ids = candidates ? [...candidates].slice(0, 3) : suggest(lookup, titles);
      suggestions.set(lookup, ids.map(id => catalog.get(id)!.title));
    }
    issues.push({
      line: i + 1, input, reason: candidates && candidates.size > 1 ? "ambiguous" : "unknown",
      suggestions: suggestions.get(lookup) ?? [],
    });
  }
  return { families: [...families], duplicates, issues };
}
