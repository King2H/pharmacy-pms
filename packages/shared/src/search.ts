/**
 * Search keys for product search (#41). Text is compared in one form: Unicode NFC, lower case, single spaces,
 * and the Ethiopic homophones written alike. Amharic spells some sounds with more than one letter series
 * (ሀ ሐ ኀ, ሰ ሠ, አ ዐ, ጸ ፀ); people type either, so search treats each family as its first series.
 *
 * The database computes the same key in `pms_search_key()` (migration 0010); a test checks they agree.
 */

/** Series (first code point of each 8-letter row) folded into the first of their family. */
export const ETHIOPIC_HOMOPHONES: readonly (readonly [from: number, to: number])[] = [
  [0x1210, 0x1200], // ሐ → ሀ
  [0x1280, 0x1200], // ኀ → ሀ
  [0x1220, 0x1230], // ሠ → ሰ
  [0x12d0, 0x12a0], // ዐ → አ
  [0x1340, 0x1338], // ፀ → ጸ
];

/** The seven vowel orders of a series, which every family above has (the 8th letter differs between rows). */
const ORDERS = 7;

const FOLD = new Map<string, string>(
  ETHIOPIC_HOMOPHONES.flatMap(([from, to]) =>
    Array.from({ length: ORDERS }, (_, i) => [String.fromCodePoint(from + i), String.fromCodePoint(to + i)] as const),
  ),
);

/** The two strings PostgreSQL's translate() needs to fold the same letters. */
export function homophoneTranslation(): { from: string; to: string } {
  return { from: [...FOLD.keys()].join(''), to: [...FOLD.values()].join('') };
}

export function searchKey(text: string): string {
  return [...text.normalize('NFC').toLowerCase()]
    .map((c) => FOLD.get(c) ?? c)
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/** At most this many words of a query are matched; more would not narrow a search further in practice. */
export const MAX_SEARCH_TOKENS = 6;

/** The words of a query as search keys, each to be found somewhere in a product's text. */
export function searchTokens(query: string): string[] {
  const key = searchKey(query);
  return key === '' ? [] : [...new Set(key.split(' '))].slice(0, MAX_SEARCH_TOKENS);
}
