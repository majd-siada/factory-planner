// Allergen sequencing (pure, a SUGGESTION only): run products with the same allergen set one after the other, so that
// the allergen changes between consecutive products (cleaning!) are as few as possible.
import type { PlanItem } from "./planning";

const NONE = "none";
const NONE_WORDS = new Set(["", "none", "ingen", "inga", "-", "n/a", "no"]);

/** The allergen set of a free-text allergen cell, normalised: lower case, trimmed, de-duplicated, sorted. Empty = "none". */
export function allergenKey(raw: string | undefined | null): string {
  const parts = (raw ?? "").toLowerCase().replace(/\bn\/a\b/g, "").split(/[,;/+&|]|\boch\b|\band\b/).map((p) => p.trim()).filter((p) => !NONE_WORDS.has(p));
  const set = [...new Set(parts)].sort();
  return set.length === 0 ? NONE : set.join("+");
}

export interface AllergenSequence {
  /** Article numbers in the suggested running order. */
  order: string[];
  /** Allergen changes between consecutive products in `order`. */
  changes: number;
  /** Allergen changes in the order the items came in. */
  before: number;
  explanation: string;
}

const countChanges = (keys: string[]) => keys.slice(1).filter((k, i) => k !== keys[i]).length;

/**
 * Same allergen set => consecutive. That is optimal: the number of changes is the number of distinct sets minus 1, which is the
 * minimum possible. Sets run in the order of their earliest shortage (no shortage last, ties stable in the input order); inside a
 * set the same rule applies.
 */
export function sequenceByAllergen(items: PlanItem[], allergenOf: (i: PlanItem) => string | undefined, lang: "en" | "sv" = "en"): AllergenSequence {
  const indexed = items.map((item, index) => ({ item, index, key: allergenKey(allergenOf(item)), shortage: item.shortageDate ?? "9999-12-31" }));
  const bySet = new Map<string, typeof indexed>();
  for (const x of indexed) (bySet.get(x.key) ?? bySet.set(x.key, []).get(x.key)!).push(x);
  const sets = [...bySet.values()].map((members) => ({
    members: [...members].sort((a, b) => (a.shortage < b.shortage ? -1 : a.shortage > b.shortage ? 1 : a.index - b.index)),
  }));
  sets.sort((a, b) => {
    const sa = a.members[0].shortage;
    const sb = b.members[0].shortage;
    return sa < sb ? -1 : sa > sb ? 1 : a.members[0].index - b.members[0].index;
  });
  const ordered = sets.flatMap((s) => s.members);
  const changes = countChanges(ordered.map((x) => x.key));
  const before = countChanges(indexed.map((x) => x.key));
  return { order: ordered.map((x) => x.item.id), changes, before, explanation: explainAllergen(changes, before, lang) };
}

/** "1 allergen change (was 2): ..." in the UI language. */
export function explainAllergen(changes: number, before: number, lang: "en" | "sv" = "en"): string {
  if (lang === "sv") return `${changes} allergenbyte${changes === 1 ? "" : "n"} (var ${before}): produkter med samma allergenuppsättning körs efter varandra, den som tar slut först börjar.`;
  return `${changes} allergen change${changes === 1 ? "" : "s"} (was ${before}): products with the same allergen set run one after the other, the set that runs out first starts.`;
}
