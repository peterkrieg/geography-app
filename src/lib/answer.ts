import type { Country } from "../shared/data-types";

/** Lowercase, strip accents/punctuation, unify "St."/"Saint", drop leading "the". */
export function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[ʻ'’`]/g, "")
    .replace(/&/g, " and ")
    .replace(/\bst\.?\s/g, "saint ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/^the /, "")
    .trim();
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n]!;
}

/** Typos allowed: none for short words, 1 from 5 letters, 2 from 10. */
const allowance = (len: number) => (len >= 10 ? 2 : len >= 5 ? 1 : 0);

export type Match = { ok: true; exact: boolean; matched: string } | { ok: false };

export function matchAnswer(input: string, accepted: string[]): Match {
  const a = normalize(input);
  if (!a) return { ok: false };
  let best: { d: number; s: string } | null = null;
  for (const s of accepted) {
    const d = levenshtein(a, normalize(s));
    if (d === 0) return { ok: true, exact: true, matched: s };
    if (!best || d < best.d) best = { d, s };
  }
  if (best && best.d <= allowance(normalize(best.s).length)) return { ok: true, exact: false, matched: best.s };
  return { ok: false };
}

export const countryNames = (c: Country) => [c.name, ...c.aliases];

/** Which country (if any) did the user name? Used to show "you said X: here it is". */
export function findCountry(input: string, pool: Country[]): Country | undefined {
  const a = normalize(input);
  if (!a) return;
  const exact = pool.find((c) => countryNames(c).some((n) => normalize(n) === a));
  if (exact) return exact;
  let best: { d: number; c: Country } | undefined;
  for (const c of pool)
    for (const n of countryNames(c)) {
      const d = levenshtein(a, normalize(n));
      if (d <= allowance(normalize(n).length) && (!best || d < best.d)) best = { d, c };
    }
  return best?.c;
}

/** Trap explanation for a known wrong capital answer. */
export function findTrap(input: string, c: Country): { answer: string; text: string } | undefined {
  const traps = c.capital?.traps;
  if (!traps) return;
  const m = matchAnswer(input, Object.keys(traps));
  return m.ok ? { answer: m.matched, text: traps[m.matched]! } : undefined;
}
