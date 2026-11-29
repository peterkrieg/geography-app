import type { Country, Fact } from "./data-types";

export const CARD_TYPES = ["locate", "identify", "capital", "flag", "languages"] as const;
export type CardType = (typeof CARD_TYPES)[number];

export const CARD_TYPE_INFO: Record<CardType, { label: string; prompt: string; fact: Fact }> = {
  locate: { label: "Locate", prompt: "Find it on the map", fact: "location" },
  identify: { label: "Identify", prompt: "Name the highlighted country", fact: "location" },
  capital: { label: "Capital", prompt: "Name the capital", fact: "capital" },
  flag: { label: "Flag", prompt: "Match the flag", fact: "flag" },
  languages: { label: "Languages", prompt: "Pick the languages most people speak", fact: "languages" },
};

export const DEFAULT_SETTINGS = {
  packs: ["core"],
  cardTypes: ["locate", "identify", "capital", "flag", "languages"] as CardType[],
  newPerDay: 15,
  retention: 0.9,
};

export const cardKey = (entityId: string, type: CardType) => `${entityId}:${type}`;
export function parseKey(key: string): { entityId: string; type: CardType } {
  const i = key.lastIndexOf(":");
  return { entityId: key.slice(0, i), type: key.slice(i + 1) as CardType };
}

export function hasCard(c: Country, type: CardType): boolean {
  switch (type) {
    case "locate":
    case "identify":
      return c.map.units.length > 0;
    case "capital":
      return c.capital !== null && c.capital.answers.length > 0;
    case "flag":
      return c.flag !== null;
    case "languages":
      return c.languages.answers.length > 0;
  }
}

/** Card type introduction offsets: learn where a country is first, then its flag, capital, etc. */
const TYPE_OFFSET: Record<CardType, number> = { locate: 0, flag: 2, capital: 4, identify: 8, languages: 12 };

/**
 * All cards for the given packs/types in the order new cards should be introduced:
 * well-known (populous) countries first, with each country's card types spread out.
 */
export function newCardOrder(countries: Country[], packs: string[], types: CardType[]): string[] {
  const pool = countries.filter((c) => packs.includes(c.pack));
  const byPop = [...pool].sort((a, b) => (b.population?.value ?? 0) - (a.population?.value ?? 0));
  const rank = new Map(byPop.map((c, i) => [c.id, i]));
  const keys: { key: string; order: number }[] = [];
  for (const c of pool)
    for (const t of types) if (hasCard(c, t)) keys.push({ key: cardKey(c.id, t), order: rank.get(c.id)! + TYPE_OFFSET[t] });
  return keys.sort((a, b) => a.order - b.order).map((k) => k.key);
}
