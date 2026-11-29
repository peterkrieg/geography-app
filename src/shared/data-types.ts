/** Shape of public/data/countries.json, shared by the pipeline, the app, and the worker. */
export type Fact = "location" | "capital" | "flag" | "languages";
export type Pack = "core" | "territories";

export interface Hook {
  kind: "shape" | "sequence" | "sound" | "trap" | "difference" | "family" | "rule" | "story";
  text: string;
  source: "curated" | "ai-draft" | "user";
}

export interface Language { code: string; name: string; pct?: number }

/** How to say a name in English. */
export interface Pron {
  /** File in /data/audio/ (a real recording). */
  audio?: string;
  /** Easy respelling with the stressed syllable in capitals, e.g. "WAH-gə-DOO-goo". */
  respell?: string;
  ipa?: string;
  credit?: string;
}

export interface SpokenLanguage {
  code: string;
  name: string;
  /** % of the population who speak it at all, first or second language (Unicode CLDR). */
  speakers?: number;
  /** % for whom it's the mother tongue / main home language (CIA World Factbook, census-based). */
  native?: number;
  status?: "official" | "regional";
  /** Widely spoken but only as a foreign/school language here (e.g. English in Germany). */
  foreign?: boolean;
}

export interface Country {
  id: string; // ISO 3166-1 alpha-3 (XKX Kosovo, GB-ENG etc.). Card history is keyed on this.
  qid: string;
  iso2?: string;
  name: string;
  aliases: string[]; // other accepted spellings when typing the name
  pack: Pack;
  kind: string;
  parent?: string;
  note?: string;
  region: string; // continent
  subregion: string;
  capital: null | {
    answers: string[]; // every accepted answer; first is the primary
    note?: string;
    coord?: [number, number];
    traps?: Record<string, string>; // common wrong answer → explanation
  };
  capitalHint?: string;
  languages: {
    official: Language[];
    /** Everything notable that's spoken, most widely spoken first. */
    spoken: SpokenLanguage[];
    /** Quiz answer: languages at least half the population speaks (or the single most spoken). Codes. */
    answers: string[];
    /** What the Factbook's "native" figures measure, e.g. "population by mother tongue". */
    nativeBasis?: string;
    note?: string;
  };
  population?: { value: number; year?: number; source: "World Bank" | "Wikidata" | "override" };
  areaKm2?: number;
  demonym?: string;
  currency?: { name: string; code?: string };
  coord?: [number, number];
  flag: null | {
    file: string;
    aspect: number; // width / height. Matters: Qatar, Nepal, Switzerland, Monaco vs Indonesia
    source: string; // Wikimedia Commons file name
    similar: { id: string; note?: string }[]; // look-alikes, with how to tell them apart
    colors: string[]; // rough colour buckets, for choosing plausible wrong answers
    note?: string;
  };
  map: {
    units: string[]; // topology unit ids that ARE this entity
    accept: string[]; // unit ids that also count when clicked (integral parts, e.g. Martinique → France)
    label: [number, number];
    bbox: [number, number, number, number]; // west, south, east, north
    tiny?: boolean; // too small to click: draw a marker
  };
  neighbors: string[];
  cities: { name: string; population: number; coord: [number, number] }[];
  hooks: Partial<Record<Fact, Hook[]>>;
  ug?: { name: string; guid?: string }; // Ultimate Geography note, for Anki import
  pron?: { name?: Pron; capital?: Pron };
  /** CIA World Factbook background (final 2026 edition) and independence date. */
  history?: { paragraphs: string[]; independence?: string };
  facts?: {
    highest?: { name: string; m: number };
    lowest?: { name: string; m: number }; // only land below sea level
    drives?: "left" | "right";
    callingCode?: string;
    tld?: string;
    anthem?: string;
    landlocked?: boolean;
    crosses?: string[]; // Equator, Tropic of Cancer, Prime Meridian…
    nativeLanguages?: { total: number; endangered: number }; // living languages native here (Glottolog)
    sizeLike?: string; // "About the size of Colorado"
    peopleLike?: string; // "About as many people as Ohio"
  };
}

export interface CountriesFile {
  meta: { builtAt: string; wikidataFetchedAt: string; sources: Record<string, string> };
  countries: Country[];
}
