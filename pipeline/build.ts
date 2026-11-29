/**
 * Merges data/raw/* (from fetch.ts) with the hand-curated files in data/ into the
 * files the app serves from public/data/. Prints and writes a change report.
 *
 *   data/entities.yaml   which entities exist (hand-maintained)
 *   data/overrides.yaml  corrections and curated facts; always beats upstream
 *   data/hooks.yaml      mnemonics / memory hooks
 *
 * Run: nub run data:build
 */
import { parse } from "yaml";
import { mkdir, rm } from "node:fs/promises";
import mapshaper from "mapshaper";
import { optimize } from "svgo";
import { neighbors as topoNeighbors } from "topojson-client";
import { readText, readJson, write, exists } from "./lib/fs";
import { pickCapitals, pickFlagFile, pickPopulation, pickAreaKm2, parsePoint, round } from "./lib/resolve";
import { parseCsv } from "./lib/csv";
import type { EntityDef } from "./lib/types";
import type { Country, Hook, Fact, Language, Pron, SpokenLanguage } from "../src/shared/data-types";

const RAW = "data/raw";
const OUT = "public/data";

const entities = parse(await readText("data/entities.yaml")) as EntityDef[];
const overrides = (parse(await readText("data/overrides.yaml")) ?? {}) as Overrides;
const hooksFile = (parse(await readText("data/hooks.yaml")) ?? {}) as Record<string, Partial<Record<Fact, HookInput[]>>>;
const wd = await readJson(`${RAW}/wikidata.json`);
const byId = new Map(entities.map((e) => [e.id, e]));
const warnings: string[] = [];
const warn = (m: string) => warnings.push(m);

interface HookInput { kind: Hook["kind"]; text: string; }
interface EntityOverride {
  name?: string;
  capital?: null | { answers: string[]; note?: string };
  traps?: Record<string, string>; // wrong capital answer → explanation
  languages?: { official?: string[]; answers?: string[]; note?: string };
  flagFile?: string;
  flagNote?: string;
  similarFlags?: string[];
  aliases?: string[];
  population?: number;
  note?: string;
  cityAdmin1?: string; // GeoNames admin1 code (UK nations)
  iso2?: string;
}
interface Overrides {
  entities: Record<string, EntityOverride>;
  flagGroups?: string[][];
  languageNames?: Record<string, string>;
  dropLanguages?: string[];
}
const ov = (id: string): EntityOverride => overrides.entities?.[id] ?? {};

// ------------------------------------------------------------------ Wikidata basics
const wdBase = new Map<string, Record<string, string>>(wd.base.map((r: any) => [r.c, r]));
const firstBy = (rows: any[], key: string) => {
  const m = new Map<string, any>();
  for (const r of rows) if (!m.has(r.c)) m.set(r.c, r[key]);
  return m;
};
const demonyms = firstBy(wd.demonyms, "demonym");
const currencies = new Map<string, { name: string; code?: string }>();
for (const r of wd.currencies) if (!currencies.has(r.c) || (r.code && !currencies.get(r.c)!.code)) currencies.set(r.c, { name: r.curLabel, code: r.code });

// ------------------------------------------------------------------ World Bank population
const wbPop = new Map<string, { value: number; year: number }>(
  (await readJson<any[]>(`${RAW}/worldbank-population.json`)).map((r) => [r.iso3, r]),
);

// ------------------------------------------------------------------ CLDR languages
const cldrTerr = (await readJson(`${RAW}/cldr/territoryInfo.json`)).supplemental.territoryInfo;
const cldrNames = (await readJson(`${RAW}/cldr/languages.json`)).main.en.localeDisplayNames.languages;
// ISO 639-3 names from Wikidata, for the many smaller languages CLDR has no English name for.
const iso639Names: Record<string, string> = (await exists(`${RAW}/iso639-names.json`)) ? await readJson(`${RAW}/iso639-names.json`) : {};
const langName = (code: string) =>
  overrides.languageNames?.[code] ?? cldrNames[code] ?? cldrNames[code.split("_")[0]!] ?? iso639Names[code] ?? code;
function cldrLanguages(iso2: string) {
  const lp = cldrTerr[iso2]?.languagePopulation as Record<string, { _officialStatus?: string; _populationPercent?: string }> | undefined;
  if (!lp) return undefined;
  const all = Object.entries(lp)
    .map(([code, v]) => ({ code: code.split("_")[0]!, status: v._officialStatus, pct: Number(v._populationPercent ?? 0) }))
    .filter((l) => !overrides.dropLanguages?.includes(l.code))
    .filter((l, i, arr) => arr.findIndex((x) => x.code === l.code) === i); // bs + bs_Cyrl → bs
  const official = all.filter((l) => l.status === "official" || l.status === "de_facto_official").sort((a, b) => b.pct - a.pct);
  return { official, all: lp };
}

/**
 * Dialects and script variants that count as speaking the main language for "what do people
 * speak here": Moroccan Arabic is Arabic, Swiss German is German, Western Panjabi is Punjabi.
 */
const LANG_MERGE: Record<string, string> = {
  pnb: "pa", lah: "pa", gsw: "de", bar: "de", aln: "sq", als: "sq", nb: "no", nn: "no", zdj: "swb", wni: "swb", wlc: "swb", swb: "swb", ary: "ar", arz: "ar", apc: "ar", ajp: "ar", aeb: "ar", arq: "ar", ayl: "ar", acm: "ar",
  ars: "ar", afb: "ar", apd: "ar", acq: "ar", shu: "ar", abv: "ar", acx: "ar", ssh: "ar", pga: "ar", mey: "ar",
};
/** World languages that are often widely spoken only because they're taught in school. */
const SCHOOL_LANGS = new Set(["en", "fr", "de", "es", "ru", "pt", "it", "ar", "zh"]);
const STATUS_RANK: Record<string, number> = { official: 3, de_facto_official: 3, official_regional: 2, official_minority: 1 };

/** Factbook language names that CLDR spells differently. */
const FB_ALIAS: Record<string, string> = {
  punjabi: "pa", pashto: "ps", pashtu: "ps", balochi: "bal", baluchi: "bal", saraiki: "skr", hindko: "hno", brahui: "brh",
  kiswahili: "sw", swahili: "sw", tagalog: "fil", filipino: "fil", bisaya: "ceb", binisaya: "ceb", cebuano: "ceb",
  hiligaynon: "hil", ilonggo: "hil", ilocano: "ilo", bikol: "bik", bicol: "bik", farsi: "fa", persian: "fa", dari: "fa",
  mandarin: "zh", "standard chinese": "zh", putonghua: "zh", cantonese: "yue", "serbo-croatian": "sh", tamazight: "zgh",
  berber: "zgh", sesotho: "st", setswana: "tn", isizulu: "zu", isixhosa: "xh", sepedi: "nso", afrikaans: "af",
  "irish (gaelic or gaeilge)": "ga", irish: "ga", greenlandic: "kl", luxembourgish: "lb", kyrgyz: "ky", kirghiz: "ky",
  turkmen: "tk", uzbek: "uz", kazakh: "kk", tajik: "tg", russian: "ru", ukrainian: "uk", belarusian: "be",
  creole: "ht", "haitian creole": "ht", "french creole": "ht", bislama: "bi", "tok pisin": "tpi", sango: "sg",
  "seychellois creole": "crs", "mauritian creole": "mfe", "cape verdean creole": "kea", fijian: "fj", hindustani: "hif",
  castilian: "es", "castilian spanish": "es", moldovan: "ro", slovene: "sl", chewa: "ny", tigrigna: "ti", xitsonga: "ts",
  maithali: "mai", nauruan: "na", "tetun prasa": "tet", "tetun terik": "tet", peuhl: "ff", asante: "ak", fante: "ak",
  sonrhai: "ses", romani: "rom", tonga: "toi", lomwe: "ngl", ndau: "ndc", chuwabo: "chw", malinke: "emk", dogon: "dts",
  samoan: "sm", tongan: "to", maltese: "mt", amharic: "am", oromo: "om", tigrinya: "ti", somali: "so", sinhala: "si",
  sinhalese: "si", dzongkha: "dz", nepali: "ne", maithili: "mai", bhojpuri: "bho", bengali: "bn", bangla: "bn",
  odia: "or", oriya: "or", kinyarwanda: "rw", kirundi: "rn", chichewa: "ny", nyanja: "ny", shona: "sn", ndebele: "nd",
};
const cldrByName = new Map<string, string>(Object.entries(cldrNames as Record<string, string>).map(([code, name]) => [name.toLowerCase(), code]));

const factbook = (await exists(`${RAW}/factbook-languages.json`)) ? await readJson<Record<string, { text: string; note?: string }>>(`${RAW}/factbook-languages.json`) : {};

/** Mother-tongue shares from the Factbook's free text, e.g. "Punjabi 38.8%, Pashto (alternate name, Pashtu) 18.2%, …". */
function factbookNative(id: string): { shares: { code: string; name: string; pct: number }[]; native: boolean; basis?: string } {
  const fb = factbook[id];
  if (!fb) return { shares: [], native: false };
  const text = fb.text.replace(/<[^>]+>/g, "");
  const items: string[] = [];
  let depth = 0, cur = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if ((ch === "," || ch === ";") && depth === 0) { items.push(cur); cur = ""; } else cur += ch;
  }
  items.push(cur);
  const shares: { code: string; name: string; pct: number }[] = [];
  for (const raw of items) {
    const item = raw.trim();
    // Figures inside brackets ("official, spoken by approximately 37.7%…") aren't a share of the whole.
    const m = item.replace(/\([^)]*\)/g, " ").match(/^(.+?)\s+(?:less than\s+)?(\d+(?:\.\d+)?)%/i);
    if (!m) continue;
    let name = m[1]!.trim();
    if (/\b(and|only|other|unspecified|none|no response|languages|multilingual)\b/i.test(name)) continue;
    name = name.split(/\/| or /)[0]!.trim();
    const key = name.toLowerCase();
    const code = FB_ALIAS[key] ?? cldrByName.get(key) ?? `x-${key.replace(/[^a-z]+/g, "-")}`;
    shares.push({ code: LANG_MERGE[code] ?? code, name, pct: Number(m[2]) });
  }
  const basis = (fb.note ?? "").replace(/<[^>]+>/g, "").match(/data represent ([^;.]+)/i)?.[1]?.trim();
  // Some countries' figures are "can speak it" (they add up to well over 100%), not mother tongue.
  const total = shares.reduce((n, x) => n + x.pct, 0);
  const native = basis && /mother|native|first language|home|household/i.test(basis) ? true
    : basis && /speak|spoken|understand/i.test(basis) ? false
    : total <= 105;
  return { shares, native, ...(basis ? { basis } : {}) };
}

/** Ranked list of what's spoken, plus the quiz answer. */
function spokenLanguages(id: string, iso2: string | undefined, official: Language[], override?: string[]) {
  // The UK nations have no ISO code of their own: use the UK's figures.
  const lp = cldrLanguages(iso2 ?? (id.startsWith("GB-") ? "GB" : ""))?.all;
  const merged = new Map<string, { speakers: number; rank: number }>();
  for (const [raw, v] of Object.entries(lp ?? {})) {
    const base = raw.split("_")[0]!;
    if (overrides.dropLanguages?.includes(base)) continue;
    const code = LANG_MERGE[base] ?? base;
    const cur = merged.get(code) ?? { speakers: 0, rank: 0 };
    // "Official" comes only from the country's official list (which overrides can correct), never CLDR alone.
    const r = (STATUS_RANK[v._officialStatus ?? ""] ?? 0) >= 3 ? 0 : (STATUS_RANK[v._officialStatus ?? ""] ?? 0);
    merged.set(code, { speakers: Math.max(cur.speakers, Number(v._populationPercent ?? 0)), rank: Math.max(cur.rank, r) });
  }
  for (const o of official) if (!merged.has(o.code)) merged.set(o.code, { speakers: o.pct ?? 0, rank: 3 });
  for (const o of official) merged.get(o.code)!.rank = Math.max(merged.get(o.code)!.rank, 3);

  const fb = factbookNative(id);
  const basis = fb.native ? fb.basis : undefined;
  const nativeOf = new Map<string, number>();
  for (const s of fb.shares) {
    if (fb.native) nativeOf.set(s.code, (nativeOf.get(s.code) ?? 0) + s.pct);
    else if (merged.has(s.code)) merged.get(s.code)!.speakers = Math.max(merged.get(s.code)!.speakers, s.pct); // a census "speaks it" figure
  }
  // Native speakers obviously speak it: CLDR sometimes lags the census.
  for (const [code, n] of nativeOf) if (merged.has(code)) merged.get(code)!.speakers = Math.max(merged.get(code)!.speakers, n);
  const shares = fb.native ? fb.shares : [];

  const list: SpokenLanguage[] = [];
  for (const [code, v] of merged) {
    const native = nativeOf.get(code);
    if (v.speakers < 3 && v.rank < 2 && (native ?? 0) < 3) continue;
    const foreign = SCHOOL_LANGS.has(code) && v.rank < 2 && (native ?? 0) < 10;
    list.push({
      code, name: official.find((o) => o.code === code)?.name ?? langName(code),
      ...(v.speakers ? { speakers: v.speakers } : {}), ...(native ? { native } : {}),
      ...(v.rank >= 3 ? { status: "official" as const } : v.rank === 2 ? { status: "regional" as const } : {}),
      ...(foreign ? { foreign: true } : {}),
    });
  }
  // Factbook languages CLDR doesn't list for this country.
  for (const s of shares) if (s.pct >= 3 && !merged.has(s.code)) list.push({ code: s.code, name: s.code.startsWith("x-") ? s.name : langName(s.code), native: nativeOf.get(s.code)! });
  list.sort((a, b) => (b.speakers ?? b.native ?? 0) - (a.speakers ?? a.native ?? 0));

  const candidates = list.filter((l) => !l.foreign && l.speakers != null);
  let answers = candidates.filter((l) => l.speakers! > 50).map((l) => l.code);
  if (!answers.length && candidates[0]) answers = [candidates[0].code];
  if (override) {
    answers = override.map((e) => e.split("=")[0]!);
    for (const entry of override) {
      const [code, display] = entry.split("=") as [string, string | undefined];
      if (!list.some((l) => l.code === code)) list.push({ code, name: display ?? langName(code) });
      else if (display) list.find((l) => l.code === code)!.name = display;
    }
  }
  return { spoken: list.slice(0, 10).concat(list.slice(10).filter((l) => answers.includes(l.code) || l.status)), answers, basis };
}

// ------------------------------------------------------------------ Ultimate Geography
const ugMain = parseCsv(await readText(`${RAW}/ug/main.csv`));
const ugCol = async (file: string, col: string) =>
  new Map(parseCsv(await readText(`${RAW}/ug/${file}.csv`)).map((r) => [r.country!, r[col]!]));
const ugGuid = await ugCol("guid", "guid");
const ugHint = await ugCol("capital_hint", "capital hint");
const ugSim = await ugCol("flag_similarity", "flag similarity");
const ugCountryInfo = await ugCol("country_info", "country info");
const ugByIso2 = new Map(ugMain.filter((r) => r["region code"]).map((r) => [r["region code"]!.toUpperCase(), r.country!]));
const UG_NAME_FOR: Record<string, string> = {
  "GB-ENG": "England", "GB-SCT": "Scotland", "GB-WLS": "Wales", "GB-NIR": "Northern Ireland",
  XKX: "Kosovo", PSE: "Palestine", ESH: "Western Sahara", FSM: "Federated States of Micronesia",
};
const ugNames = new Set(ugMain.map((r) => r.country!));
const ugNameToId = new Map<string, string>();

// ------------------------------------------------------------------ Assemble entity records
const iso2Of = (e: EntityDef) => ov(e.id).iso2 ?? wdBase.get(e.qid)?.iso2;
const countries: Country[] = [];
for (const e of entities) {
  const o = ov(e.id);
  const base = wdBase.get(e.qid);
  if (!base) warn(`${e.id}: missing from Wikidata results`);
  const iso2 = iso2Of(e);

  // Capital
  let capital: Country["capital"] = null;
  if (o.capital !== null) {
    const cands = pickCapitals(wd.capitals, e.qid);
    if (o.capital) {
      capital = {
        answers: o.capital.answers,
        note: o.capital.note,
        coord: cands.find((c) => c.name === o.capital!.answers[0])?.coord ?? cands[0]?.coord,
      };
      const upstream = cands.map((c) => c.name).sort().join("|");
      if (cands.length && !cands.some((c) => o.capital!.answers.includes(c.name) || /^Q\d+$/.test(c.name)))
        warn(`${e.id}: capital override ${o.capital.answers.join("/")} shares nothing with Wikidata (${upstream})`);
    } else if (cands.length === 1) {
      capital = { answers: [cands[0]!.name], coord: cands[0]!.coord };
    } else if (cands.length > 1) {
      warn(`${e.id}: ${cands.length} capitals in Wikidata (${cands.map((c) => c.name).join(", ")}); add an override`);
      capital = { answers: cands.map((c) => c.name), coord: cands[0]!.coord };
    } else {
      warn(`${e.id}: no capital in Wikidata; set capital in overrides (or null)`);
    }
  }
  if (capital && o.traps) capital.traps = o.traps;
  if (capital && !capital.coord) warn(`${e.id}: capital ${capital.answers[0]} has no coordinates`);

  // Languages
  let languages: Country["languages"] = { official: [], spoken: [], answers: [] };
  const cl = iso2 ? cldrLanguages(iso2) : undefined;
  if (o.languages?.official) {
    languages.official = o.languages.official.map((entry) => {
      const [code, display] = entry.split("=") as [string, string | undefined];
      const pct = Number(Object.entries(cl?.all ?? {}).find(([k]) => k.split("_")[0] === code)?.[1]._populationPercent ?? 0);
      return { code, name: display ?? langName(code), ...(pct ? { pct } : {}) };
    });
  } else if (cl) {
    languages.official = cl.official.map((l) => ({ code: l.code, name: langName(l.code), pct: l.pct }));
  }
  const sp = spokenLanguages(e.id, iso2, languages.official, o.languages?.answers);
  languages.spoken = sp.spoken;
  languages.answers = sp.answers;
  if (sp.basis) languages.nativeBasis = sp.basis;
  if (!languages.answers.length) warn(`${e.id}: no most-spoken language`);
  if (o.languages?.note) languages.note = o.languages.note;
  if (!languages.official.length) warn(`${e.id}: no official languages`);
  if (languages.official.length > 4 && !o.languages) warn(`${e.id}: ${languages.official.length} official languages (${languages.official.map((l) => l.name).join(", ")}); consider an override`);

  // Population: overrides > World Bank > Wikidata
  const wb = wbPop.get(e.id);
  const wdp = pickPopulation(wd.population, e.qid);
  const population = o.population
    ? { value: o.population, source: "override" as const }
    : wb
      ? { value: wb.value, year: wb.year, source: "World Bank" as const }
      : wdp
        ? { ...wdp, source: "Wikidata" as const }
        : undefined;
  if (!population) warn(`${e.id}: no population`);

  // Ultimate Geography join (for hints, flag notes, and Anki import)
  const ugName =
    UG_NAME_FOR[e.id] ?? (iso2 ? ugByIso2.get(iso2) : undefined) ?? (ugNames.has(o.name ?? e.name) ? (o.name ?? e.name) : undefined);
  if (ugName) ugNameToId.set(ugName, e.id);
  else warn(`${e.id}: not found in Ultimate Geography`);

  countries.push({
    id: e.id,
    qid: e.qid,
    iso2,
    name: o.name ?? e.name,
    aliases: o.aliases ?? [],
    pack: e.pack,
    kind: e.kind,
    parent: e.parent,
    note: o.note ?? (ugName ? clean(ugCountryInfo.get(ugName)) : undefined),
    region: "",
    subregion: "",
    capital,
    capitalHint: ugName ? clean(ugHint.get(ugName)) : undefined,
    languages,
    population,
    areaKm2: pickAreaKm2(wd.area, e.qid),
    demonym: demonyms.get(e.qid),
    currency: currencies.get(e.qid),
    coord: parsePoint(base?.coord),
    flag: { file: `flags/${e.id}.svg`, aspect: 1.5, source: "", similar: [], colors: [], note: o.flagNote },
    map: { units: [], accept: [], label: [0, 0], bbox: [0, 0, 0, 0] },
    neighbors: [],
    cities: [],
    hooks: {},
    ug: ugName ? { name: ugName, guid: ugGuid.get(ugName) } : undefined,
  });
}
const byCountry = new Map(countries.map((c) => [c.id, c]));

// Flag look-alikes: UG notes ("Moldova (wider, coat of arms with eagle), …") + overrides
for (const c of countries) {
  const text = c.ug ? clean(ugSim.get(c.ug.name)) : undefined;
  const sims: NonNullable<Country["flag"]>["similar"] = [];
  if (text) {
    for (const m of text.matchAll(/([^,(]+?)\s*\(([^)]*)\)/g)) {
      const id = ugNameToId.get(m[1]!.trim());
      if (id) sims.push({ id, note: m[2]!.trim() });
    }
    if (!sims.length) c.flag!.note ??= text;
  }
  for (const id of ov(c.id).similarFlags ?? []) if (!sims.some((s) => s.id === id)) sims.push({ id });
  c.flag!.similar = sims;
}
// Curated look-alike groups: every member is similar to every other.
for (const group of overrides.flagGroups ?? []) {
  for (const id of group) {
    const c = byCountry.get(id);
    if (!c) { warn(`flagGroups: unknown entity ${id}`); continue; }
    for (const other of group) if (other !== id && !c.flag!.similar.some((s) => s.id === other)) c.flag!.similar.push({ id: other });
  }
}
// Make similarity symmetric so both flags in a pair quiz against each other.
for (const c of countries)
  for (const s of c.flag!.similar) {
    const other = byCountry.get(s.id);
    if (other && !other.flag!.similar.some((x) => x.id === c.id)) other.flag!.similar.push({ id: c.id, note: s.note });
  }

// Hooks
for (const [id, facts] of Object.entries(hooksFile)) {
  const c = byCountry.get(id);
  if (!c) { warn(`hooks.yaml: unknown entity ${id}`); continue; }
  for (const [fact, list] of Object.entries(facts!)) c.hooks[fact as Fact] = list!.map((h) => ({ ...h, source: "curated" as const }));
}

// ------------------------------------------------------------------ Geometry
console.log("Geometry…");
const ne = await readJson(`${RAW}/ne/ne_10m_admin_0_map_units.geojson`);
// Natural Earth ADM0 codes that differ from our ids
const ADM0_ALIAS: Record<string, string> = { SDS: "SSD", PSX: "PSE", SAH: "ESH", KOS: "XKX", SOL: "SOM", CYN: "CYP", CNM: "CYP", KAB: "KAZ" };
// Map units merged into one shape (no internal borders); everything else keeps its own unit.
const DISSOLVE: Record<string, string> = {
  BFR: "BEL", BWR: "BEL", BCR: "BEL", BHF: "BIH", BIS: "BIH", BHB: "BIH", GEG: "GEO", GEA: "GEO",
  SRV: "SRB", SRS: "SRB", IRK: "IRQ", IRR: "IRQ", PNX: "PNG", PNB: "PNG", SOX: "SOM", SOP: "SOM", SOL: "SOM",
  KNX: "KOR", KNZ: "PRK", SYU: "SYR", SYX: "SYR", ACA: "ATG", ACB: "ATG", CYN: "CYP", CNM: "CYP",
  TZZ: "TZA", GAZ: "PSE", WEB: "PSE", NOW: "NOR", PRX: "PRT", FXX: "FRA", NLX: "NLD", KAB: "KAZ",
  ENG: "GB-ENG", SCT: "GB-SCT", WLS: "GB-WLS", NIR: "GB-NIR", SDS: "SSD", SAH: "ESH", KOS: "XKX",
};
interface UnitInfo { id: string; name: string; entity: string | null; owner: string | null; continent: string; region: string; subregion: string; label: [number, number]; }
const units = new Map<string, UnitInfo>();
for (const f of ne.features) {
  const p = f.properties;
  const gu: string = p.GU_A3;
  const id = DISSOLVE[gu] ?? gu;
  const adm0 = ADM0_ALIAS[p.ADM0_A3] ?? p.ADM0_A3;
  const entity = byId.has(id) ? id : null;
  // owner: the entity this shape is legally part of (Martinique → France, England → UK, French Guiana → France)
  const owner = byId.has(adm0) && adm0 !== entity ? adm0 : null;
  if (!units.has(id)) {
    units.set(id, {
      id, entity, owner,
      name: entity ? byCountry.get(entity)!.name : p.NAME_EN ?? p.NAME,
      continent: p.CONTINENT, region: p.REGION_UN, subregion: p.SUBREGION,
      label: [round(p.LABEL_X, 3), round(p.LABEL_Y, 3)],
    });
  }
  f.properties = { u: id };
}

const res = await mapshaper.applyCommands(
  `-i units.geojson -dissolve2 u -simplify weighted 6% keep-shapes -clean -o world.topo.json format=topojson quantization=100000`,
  { "units.geojson": ne },
);
const topo = JSON.parse(res["world.topo.json"]!.toString());
const objName = Object.keys(topo.objects)[0]!;
const geoms = topo.objects[objName].geometries as { properties: { u: string }; type: string }[];
// Attach unit metadata to each shape
for (const g of geoms) {
  const u = units.get(g.properties.u)!;
  g.properties = { u: u.id, n: u.name, ...(u.entity ? { e: u.entity } : {}), ...(u.owner ? { o: u.owner } : {}) } as any;
}
topo.objects = { units: topo.objects[objName] };

// Per-entity map info
const { geoBounds, geoArea } = await import("d3-geo");
const { feature } = await import("topojson-client");
const fc = feature(topo, topo.objects.units) as unknown as GeoJSON.FeatureCollection;
const featById = new Map(fc.features.map((f: any) => [f.properties.u, f]));
for (const c of countries) {
  const own = [...units.values()].filter((u) => u.entity === c.id).map((u) => u.id);
  const constituents = countries.filter((x) => x.parent === c.id && x.kind === "constituent").map((x) => x.id);
  // Clicking an integral part (Martinique, Azores, French Guiana) also counts as the parent.
  const integral = [...units.values()].filter((u) => u.owner === c.id && !constituents.includes(u.id)).map((u) => u.id);
  c.map.units = [...own, ...constituents];
  c.map.accept = integral;
  if (!c.map.units.length) { warn(`${c.id}: no map shape`); continue; }
  const focus = c.map.units.map((u) => featById.get(u)).filter(Boolean);
  const b = geoBounds({ type: "FeatureCollection", features: focus } as any);
  c.map.bbox = [round(b[0][0], 2), round(b[0][1], 2), round(b[1][0], 2), round(b[1][1], 2)];
  const u0 = units.get(c.map.units[0]!)!;
  c.map.label = c.id === "GBR" ? [-2, 53.5] : u0.label;
  c.region = u0.continent;
  c.subregion = u0.subregion;
  const areaSr = focus.reduce((s: number, f: any) => s + geoArea(f), 0);
  c.map.tiny = areaSr * 6371 ** 2 < 3000; // km²: draw a clickable marker for microstates
}

// Fun facts: which famous lines a country's actual shape crosses, plus Wikidata trivia.
const LINES: [string, "lat" | "lon", number][] = [
  ["Arctic Circle", "lat", 66.563], ["Tropic of Cancer", "lat", 23.436], ["Equator", "lat", 0],
  ["Tropic of Capricorn", "lat", -23.436], ["Antarctic Circle", "lat", -66.563], ["Prime Meridian", "lon", 0],
];
function crosses(features: any[]): string[] {
  const rings: number[][][] = [];
  for (const f of features) {
    const g = f.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    for (const poly of polys) rings.push(poly[0]);
  }
  return LINES.filter(([, axis, v]) =>
    rings.some((r) => {
      const xs = r.map((p) => (axis === "lat" ? p[1]! : p[0]!));
      const lo = Math.min(...xs), hi = Math.max(...xs);
      return lo < v && v < hi && (axis === "lat" || hi - lo < 180); // skip rings wrapping the antimeridian
    }),
  ).map(([name]) => name);
}
// Living languages native to each country (Glottolog): leave out extinct ones, sign languages and bookkeeping entries.
const nativeLangs = new Map<string, { total: number; endangered: number }>();
if (await exists(`${RAW}/glottolog/languages.csv`)) {
  const aes = new Map<string, string>();
  for (const r of parseCsv(await readText(`${RAW}/glottolog/values.csv`))) if (r.Parameter_ID === "aes") aes.set(r.Language_ID!, r.Code_ID!);
  const SKIP = new Set(["sign1238", "book1242", "unat1236", "arti1236", "spee1234"]);
  for (const l of parseCsv(await readText(`${RAW}/glottolog/languages.csv`))) {
    const status = aes.get(l.ID!);
    if (l.Level !== "language" || SKIP.has(l.Family_ID!) || status === "aes-extinct") continue;
    for (const cc of (l.Countries ?? "").split(";").filter(Boolean)) {
      const n = nativeLangs.get(cc) ?? { total: 0, endangered: 0 };
      n.total++;
      if (status && /threatened|shifting|moribund|nearly_extinct/.test(status)) n.endangered++;
      nativeLangs.set(cc, n);
    }
  }
}
// "About the size of Colorado": compare with US states, or familiar small places below that.
const usStates: { name: string; km2: number; pop: number }[] = (await exists(`${RAW}/us-states.json`)) ? await readJson(`${RAW}/us-states.json`) : [];
// US cities (GeoNames), for populations smaller than any state: "about as many people as Boise".
const usCities = (await readText(`${RAW}/cities15000.txt`)).split("\n").map((l) => l.split("\t"))
  .filter((f) => f[8] === "US" && f[7] !== "PPLX" && Number(f[14]) >= 100_000).map((f) => ({ name: f[1]!, v: Number(f[14]) })); // only cities people have heard of
const SMALL_AREAS = [{ name: "Washington, D.C.", km2: 177 }, { name: "Manhattan", km2: 59 }, { name: "Central Park", km2: 3.41 }];
const nearest = <T extends { v: number }>(value: number, xs: T[]) => [...xs].sort((a, b) => Math.abs(Math.log(value / a.v)) - Math.abs(Math.log(value / b.v)))[0]!;
function compareTo(value: number, refs: { name: string; v: number }[], big: string, small: { name: string; v: number }[]): { ref: string; ratio: number } | undefined {
  if (!refs.length || !value) return;
  const max = Math.max(...refs.map((r) => r.v)), min = Math.min(...refs.map((r) => r.v));
  if (value > max) { const ref = refs.find((r) => r.name === big)!; return { ref: ref.name, ratio: value / ref.v }; }
  if (value < min) {
    if (!small.length) return;
    const near = nearest(value, small);
    if (Math.abs(Math.log(value / near.v)) > Math.log(3) && near.v > 1000) return; // nothing familiar nearby: say nothing
    return { ref: near.name, ratio: value / near.v };
  }
  const near = nearest(value, refs);
  return { ref: near.name, ratio: value / near.v };
}
/** Honest wording: "about the same" only within ±7%, otherwise a real percentage or multiple. */
function describe(cmp: { ref: string; ratio: number } | undefined, what: "size" | "people") {
  if (!cmp) return;
  const { ref, ratio: r } = cmp;
  const size = what === "size";
  const pct = (x: number) => { const p = Math.abs(x - 1) * 100; return p < 30 ? Math.round(p / 5) * 5 : Math.round(p / 10) * 10; };
  if (Math.abs(r - 1) <= 0.07) return size ? `About the size of ${ref}` : `About as many people as ${ref}`;
  if (r > 1 && r < 1.75) return size ? `About ${pct(r)}% bigger than ${ref}` : `About ${pct(r)}% more people than ${ref}`;
  if (r < 1 && r > 0.6) return size ? `About ${pct(r)}% smaller than ${ref}` : `About ${pct(r)}% fewer people than ${ref}`;
  if (r >= 1.75) { const m = r < 10 ? (Math.round(r * 2) / 2).toString() : Math.round(r).toLocaleString(); return size ? `About ${m}× the size of ${ref}` : `About ${m}× as many people as ${ref}`; }
  const share = Math.max(1, Math.round(100 * r));
  return size ? `About ${share}% the size of ${ref}` : `About ${share}% as many people as ${ref}`;
}

const factRows = (await exists(`${RAW}/facts.json`)) ? await readJson<any[]>(`${RAW}/facts.json`) : [];
for (const c of countries) {
  const rows = factRows.filter((r) => r.c === c.qid);
  const facts: NonNullable<Country["facts"]> = {};
  const high = rows.filter((r) => r.hElev && r.highLabel && !/^Q\d+$/.test(r.highLabel)).sort((a, b) => b.hElev - a.hElev)[0];
  if (high) facts.highest = { name: high.highLabel, m: Math.round(Number(high.hElev)) };
  // Only real dry-land depressions: Wikidata's "lowest point" is often an ocean or undersea trench.
  const low = rows.filter((r) => r.lElev && Number(r.lElev) < 0 && Number(r.lElev) > -500 && !/ocean|deep|trench|^(\w+ )?sea$(?<!dead sea)/i.test(r.lowLabel)).sort((a, b) => a.lElev - b.lElev)[0];
  if (low) facts.lowest = { name: low.lowLabel, m: Math.round(Number(low.lElev)) };
  const side = rows.find((r) => r.sideLabel)?.sideLabel;
  if (side === "left" || side === "right") facts.drives = side;
  const code = rows.find((r) => r.code)?.code;
  if (code) facts.callingCode = code.startsWith("+") ? code : `+${code}`;
  const tld = rows.find((r) => r.tld)?.tld;
  if (tld) facts.tld = tld;
  const anthem = rows.find((r) => r.anthemLabel && !/^Q\d+$/.test(r.anthemLabel))?.anthemLabel;
  if (anthem) facts.anthem = anthem;
  if (rows.some((r) => r.ll === "true")) facts.landlocked = true;
  if (c.areaKm2 && c.id !== "USA") facts.sizeLike = describe(compareTo(c.areaKm2, usStates.map((x) => ({ name: x.name, v: x.km2 })), "Texas", SMALL_AREAS.map((x) => ({ name: x.name, v: x.km2 }))), "size");
  if (c.population?.value && c.id !== "USA") facts.peopleLike = describe(compareTo(c.population.value, usStates.map((x) => ({ name: x.name, v: x.pop })), "California", usCities), "people");
  const nl = c.iso2 ? nativeLangs.get(c.iso2) : undefined;
  if (nl) facts.nativeLanguages = nl;
  const lines = crosses(c.map.units.map((u) => featById.get(u)).filter(Boolean) as any[]);
  if (lines.length) facts.crosses = lines;
  if (Object.keys(facts).length) c.facts = facts;
}

// History: the Factbook's "Background" paragraphs and independence date.
const fbHistory = (await exists(`${RAW}/factbook-history.json`)) ? await readJson<Record<string, { background?: string; independence?: string }>>(`${RAW}/factbook-history.json`) : {};
/** Acronyms that stay in caps; every other all-caps word in Factbook prose is a surname ("Abdelmadjid TEBBOUNE"). */
const ACRONYMS = new Set(("NATO OPEC AIDS ANZAC ANZUS ASEAN AQIM ASSK CEPA COFA COVID ECOWAS EUFOR FARC FIFA FRELIMO FUNCINPEC HAMAS HKSAR ISIS JCPOA KANU MONUSCO MORENA " +
  "NAFTA NARC OECD OPBAT RENAMO SWAPO UNITA UMNO UNMIK UNMO UNSC USMCA USSR MPLA SFOR SFRY TPLF TRNC TTPI DPRK CNMI EDSA EEBC ABOP LTTE NCPO WWII CNRD CNSP GDP MEC").split(" "));
const SHORT_NAMES = new Set("ABE HUN DAW KYI SUN SEN POL POT ROH IBN SAN OLI SUU ABD ALI BEN BIN BIO BOM COR DOE DOS FOX KIM MAO MIN MOI VAZ WIN".split(" "));
function factbookProse(html: string): string[] {
  const paras = html.replace(/<\/p>\s*<p>|<br\s*\/?>\s*<br\s*\/?>/g, "\n\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .split(/\n\n+/).map((x) => x.replace(/\s+/g, " ").replace(/ -- /g, " — ").trim()).filter(Boolean);
  const title = (w: string) => w[0] + w.slice(1).toLowerCase();
  return paras.map((p) => p.replace(/(?<![\p{L}])[\p{Lu}]{3,}(?![\p{L}])/gu, (w) =>
    (w.length >= 4 ? !ACRONYMS.has(w) && /[AEIOUYÖÜ]/.test(w) : SHORT_NAMES.has(w)) ? title(w) : w));
}
for (const c of countries) {
  const h = fbHistory[c.id];
  if (!h) continue;
  const paras = h.background ? factbookProse(h.background) : [];
  // Skip "no official date of independence: 486 …" lists; the background covers those.
  const ind = h.independence && !/^no official/i.test(h.independence) ? h.independence.split(";")[0]!.replace(/\(([^)]*)$/, "($1)").replace(/\(from ([^)]+)\)/, "from $1").replace(/\s+/g, " ").trim() : undefined;
  if (paras.length || ind) c.history = { paragraphs: paras, ...(ind ? { independence: ind } : {}) };
}

// Neighbors from shared borders in the topology
const nb = topoNeighbors(topo.objects.units.geometries as any);
const unitEntity = (i: number) => {
  const p = (geoms[i] as any).properties;
  return p.e ?? p.o ?? null;
};
for (let i = 0; i < geoms.length; i++) {
  const a = unitEntity(i);
  if (!a) continue;
  for (const j of nb[i]!) {
    const b = unitEntity(j);
    if (b && b !== a) {
      const ca = byCountry.get(a)!, cb = byCountry.get(b)!;
      if (!ca.neighbors.includes(b)) ca.neighbors.push(b);
      if (!cb.neighbors.includes(a)) cb.neighbors.push(a);
    }
  }
}
// UK nations border each other; the UK itself borders Ireland via Northern Ireland.
for (const c of countries) {
  const kids = countries.filter((x) => x.parent === c.id && x.kind === "constituent");
  for (const k of kids) for (const n of k.neighbors) if (!kids.some((x) => x.id === n) && n !== c.id && !c.neighbors.includes(n)) c.neighbors.push(n);
}
for (const c of countries) c.neighbors.sort();

// ------------------------------------------------------------------ Cities (GeoNames)
console.log("Cities…");
const cityRows = (await readText(`${RAW}/cities15000.txt`)).split("\n");
const citiesByIso2 = new Map<string, { name: string; pop: number; coord: [number, number]; admin1: string; capital: boolean }[]>();
for (const line of cityRows) {
  if (!line) continue;
  const f = line.split("\t");
  const code = f[7]!;
  if (code === "PPLX" || code === "PPLH" || code === "PPLQ" || code === "PPLW") continue; // sections / historical / abandoned
  const cc = f[8]!;
  const list = citiesByIso2.get(cc) ?? [];
  list.push({ name: f[1]!, pop: Number(f[14]), coord: [round(Number(f[5]), 3), round(Number(f[4]), 3)], admin1: f[10]!, capital: code === "PPLC" });
  citiesByIso2.set(cc, list);
}
const UK_ADMIN1: Record<string, string> = { "GB-ENG": "ENG", "GB-SCT": "SCT", "GB-WLS": "WLS", "GB-NIR": "NIR" };
for (const c of countries) {
  const iso2 = c.id.startsWith("GB-") ? "GB" : c.iso2;
  let list = iso2 ? citiesByIso2.get(iso2) ?? [] : [];
  if (UK_ADMIN1[c.id]) list = list.filter((x) => x.admin1 === UK_ADMIN1[c.id]);
  c.cities = [...list].sort((a, b) => b.pop - a.pop).slice(0, 10).map((x) => ({ name: x.name, population: x.pop, coord: x.coord }));
  if (!c.cities.length) warn(`${c.id}: no cities`);
}

// ------------------------------------------------------------------ Flags
console.log("Flags…");
/** No official flag: these get no flag card. */
const NO_FLAG = ["GB-NIR", "ESH"];
const manifest = await readJson<Record<string, string>>(`${RAW}/flags/manifest.json`);
await rm(`${OUT}/flags`, { recursive: true, force: true });
await mkdir(`${OUT}/flags`, { recursive: true });
for (const c of countries) {
  const src = `${RAW}/flags/${c.id}.svg`;
  if (!(await exists(src))) {
    if (!NO_FLAG.includes(c.id)) warn(`${c.id}: flag file missing`);
    c.flag = null;
    continue;
  }
  const svg = await readText(src);
  const { aspect, svg: out, colors } = normalizeSvg(svg, c.id);
  c.flag!.aspect = round(aspect, 4);
  c.flag!.colors = colors;
  c.flag!.source = manifest[c.id] ?? "";
  await write(`${OUT}/flags/${c.id}.svg`, out);
}

function normalizeSvg(svg: string, id: string) {
  // width/height win over viewBox: many Commons flags stretch with preserveAspectRatio="none".
  const root = svg.match(/<svg[^>]*>/)?.[0] ?? "";
  const w = Number(root.match(/\swidth="([\d.]+)(px)?"/)?.[1]);
  const h = Number(root.match(/\sheight="([\d.]+)(px)?"/)?.[1]);
  const out = optimize(svg, {
    multipass: true,
    plugins: [{ name: "preset-default", params: { overrides: { cleanupIds: false } } }, "removeDimensions"],
  }).data;
  const vb = out.match(/viewBox="([-\d.e\s,]+)"/);
  let aspect = 1.5;
  if (w && h) aspect = w / h;
  else if (vb) {
    const [, , w, h] = vb[1]!.trim().split(/[\s,]+/).map(Number);
    aspect = w! / h!;
  } else warn(`${id}: flag has no viewBox`);
  if (!vb) warn(`${id}: flag has no viewBox`);
  return { aspect, svg: out, colors: flagColors(out) };
}

/**
 * Rough colour signature used to pick convincing wrong answers in flag quizzes.
 * Field colours almost always come first in the file; emblems come later, so only the
 * first few fills count.
 */
function flagColors(svg: string): string[] {
  const hexes = [...svg.matchAll(/(?:fill|stop-color)[=:]"?(#[0-9a-fA-F]{3,6}|white|red|blue|black|green|yellow)/g)].map((m) => m[1]!);
  const named: Record<string, string> = { white: "#fff", red: "#f00", blue: "#00f", black: "#000", green: "#080", yellow: "#ff0" };
  const buckets: string[] = [];
  for (const raw of hexes.slice(0, 12)) {
    const b = colorBucket(named[raw] ?? raw);
    if (b && !buckets.includes(b)) buckets.push(b);
  }
  if (!/fill=/.test(svg.slice(0, 400)) && !buckets.includes("black")) buckets.unshift("black"); // default fill is black
  return buckets.sort();
}
function colorBucket(hex: string): string | undefined {
  let h = hex.slice(1);
  if (h.length === 3) h = [...h].map((x) => x + x).join("");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (l > 0.88) return "white";
  if (l < 0.13) return "black";
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (s < 0.18) return l > 0.5 ? "white" : "black";
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 18 || hue >= 330) return "red";
  if (hue < 45) return "orange";
  if (hue < 70) return "yellow";
  if (hue < 165) return "green";
  if (hue < 265) return "blue";
  return "red"; // purples / maroons read as red on flags (Qatar, Latvia)
}

// ------------------------------------------------------------------ Write + change report
const prevPath = `${OUT}/countries.json`;
const prev: Country[] = (await exists(prevPath)) ? (await readJson<{ countries: Country[] }>(prevPath)).countries : [];
const meta = {
  builtAt: new Date().toISOString(),
  wikidataFetchedAt: wd.fetchedAt,
  sources: {
    wikidata: "Wikidata (CC0)",
    naturalEarth: "Natural Earth v5.1.2 (public domain)",
    geonames: "GeoNames (CC BY 4.0)",
    worldBank: "World Bank WDI SP.POP.TOTL (CC BY 4.0)",
    cldr: "Unicode CLDR 49 (Unicode License)",
    factbook: "CIA World Factbook, final 2026 edition (public domain)",
    glottolog: "Glottolog 5.4 (CC BY 4.0)",
    ultimateGeography: "Ultimate Geography v5.3 (public domain)",
    flags: "Wikimedia Commons (mostly public domain; see flag.source)",
  },
};
// Pronunciations (from pipeline/pronunciations.ts). Skip any recorded for a name that has since changed.
if (await exists("data/pronunciations.json")) {
  const prons = await readJson<Record<string, Record<"name" | "capital", Pron & { text?: string }>>>("data/pronunciations.json");
  for (const c of countries) {
    const p = prons[c.id];
    if (!p) continue;
    const ok = (x: (Pron & { text?: string }) | undefined, text: string | undefined) => (x && (!x.text || x.text === text) ? (({ text: _t, ...rest }) => rest)(x) : undefined);
    const name = ok(p.name, c.name), capital = ok(p.capital, c.capital?.answers[0]);
    if (name || capital) c.pron = { ...(name ? { name } : {}), ...(capital ? { capital } : {}) };
  }
}
countries.sort((a, b) => a.name.localeCompare(b.name));
await write(prevPath, JSON.stringify({ meta, countries }));
await write(`${OUT}/world.topo.json`, JSON.stringify(topo));

const report = changeReport(prev, countries);
await write("data/CHANGES.md", report);
await write("data/WARNINGS.txt", warnings.join("\n") + "\n");

const topoKb = Math.round(JSON.stringify(topo).length / 1024);
const ctyKb = Math.round(JSON.stringify({ meta, countries }).length / 1024);
console.log(`\n${countries.length} entities · countries.json ${ctyKb} KB · world.topo.json ${topoKb} KB`);
console.log(`${warnings.length} warnings → data/WARNINGS.txt`);
console.log(report.split("\n").slice(0, 40).join("\n"));

// ------------------------------------------------------------------ helpers
function clean(s?: string) {
  if (!s) return undefined;
  const t = s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  return t || undefined;
}

/** Facts users are quizzed on need a human look before they change; the rest is informational. */
function changeReport(before: Country[], after: Country[]) {
  if (!before.length) return `# Data changes\n\nInitial build: ${after.length} entities.\n`;
  const old = new Map(before.map((c) => [c.id, c]));
  const quiz: string[] = [], info: string[] = [];
  const s = (v: unknown) => JSON.stringify(v);
  for (const c of after) {
    const o = old.get(c.id);
    if (!o) { quiz.push(`- **${c.name}**: new entity`); continue; }
    const q = (label: string, a: unknown, b: unknown) => { if (s(a) !== s(b)) quiz.push(`- **${c.name}** ${label}: ${s(a)} → ${s(b)}`); };
    q("capital", o.capital?.answers, c.capital?.answers);
    q("official languages", o.languages.official.map((l) => l.code), c.languages.official.map((l) => l.code));
    q("most spoken languages", o.languages.answers, c.languages.answers);
    q("flag", o.flag?.source, c.flag?.source);
    q("map units", o.map.units, c.map.units);
    q("name", o.name, c.name);
    const pa = o.population?.value ?? 0, pb = c.population?.value ?? 0;
    if (pa && Math.abs(pb - pa) / pa > 0.005) info.push(`- ${c.name} population: ${pa.toLocaleString()} → ${pb.toLocaleString()}`);
    if (s(o.cities.map((x) => x.name)) !== s(c.cities.map((x) => x.name))) info.push(`- ${c.name} top cities changed`);
  }
  for (const o of before) if (!after.some((c) => c.id === o.id)) quiz.push(`- **${o.name}**: removed`);
  return `# Data changes\n\n## Quiz facts (review before merging): ${quiz.length}\n${quiz.join("\n") || "none"}\n\n## Informational: ${info.length}\n${info.join("\n") || "none"}\n`;
}
