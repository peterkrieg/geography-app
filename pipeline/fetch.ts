/**
 * Downloads every upstream source into data/raw/ (gitignored).
 * Run: nub run data:fetch   (or data:update to fetch + build)
 *
 * Sources
 *   Wikidata SPARQL      capitals, languages, population, area, flags, demonyms, currency
 *   Natural Earth v5.1.2 country / territory shapes (GeoJSON, pinned release)
 *   GeoNames dump        cities with population >= 15k (for "top cities")
 *   World Bank API       population (authoritative where available)
 *   Unicode CLDR         official / de facto languages per territory, with speaker percentages
 *   Glottolog            living languages native to each country (CC BY 4.0)
 *   CIA World Factbook   mother-tongue shares per country (final edition, Feb 2026; public domain / CC0)
 *   Ultimate Geography   public-domain capital hints and flag-similarity notes (pinned release)
 *   Wikimedia Commons    flag SVGs (file names come from Wikidata)
 */
import { readText, readJson, write, exists, sleep } from "./lib/fs";
import { parse } from "yaml";
import { unzipSync } from "fflate";
import { mkdir } from "node:fs/promises";
import { sparql, qid, USER_AGENT } from "./lib/sparql";
import type { EntityDef } from "./lib/types";

const RAW = "data/raw";
const NE_VERSION = "v5.1.2";
const UG_VERSION = "v5.3";
const CLDR_VERSION = "49.0.0";
// The CIA retired the Factbook on 2026-02-04; this pins the community JSON mirror's final data.
const GLOTTOLOG_VERSION = "v5.4";
const FACTBOOK_SHA = "144d6977b2b01ac1cbd220de754c0a005616760b";

const entities = parse(await readText("data/entities.yaml")) as EntityDef[];
const only = process.argv.slice(2); // optional: limit to named sources
const want = (s: string) => only.length === 0 || only.includes(s);
await mkdir(RAW, { recursive: true });

async function download(url: string, dest: string) {
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  await write(dest, res);
}

// ---------------------------------------------------------------- Wikidata
if (want("wikidata")) {
  console.log("Wikidata…");
  const values = entities.map((e) => `wd:${e.qid}`).join(" ");
  const label = `SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }`;

  // Statement-level queries (p:/ps:/pq:) so the build step can see rank and end dates
  // and pick the *current* value itself rather than trusting "truthy" wdt: values.
  const queries: Record<string, string> = {
    base: `SELECT ?c ?cLabel ?iso2 ?coord WHERE { VALUES ?c { ${values} }
      OPTIONAL { ?c wdt:P297 ?iso2 } OPTIONAL { ?c wdt:P625 ?coord } ${label} }`,
    capitals: `SELECT ?c ?st ?cap ?capLabel ?rank ?start ?end ?coord ?role ?roleLabel WHERE { VALUES ?c { ${values} }
      ?c p:P36 ?st . ?st ps:P36 ?cap ; wikibase:rank ?rank .
      OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end } OPTIONAL { ?st pq:P3831 ?role }
      OPTIONAL { ?cap wdt:P625 ?coord } ${label} }`,
    languages: `SELECT ?c ?lang ?langLabel ?rank ?end ?code WHERE { VALUES ?c { ${values} }
      ?c p:P37 ?st . ?st ps:P37 ?lang ; wikibase:rank ?rank .
      OPTIONAL { ?st pq:P582 ?end } OPTIONAL { ?lang wdt:P218 ?code } ${label} }`,
    population: `SELECT ?c ?pop ?date ?rank WHERE { VALUES ?c { ${values} }
      ?c p:P1082 ?st . ?st ps:P1082 ?pop ; wikibase:rank ?rank . OPTIONAL { ?st pq:P585 ?date } }`,
    area: `SELECT ?c ?m2 ?rank WHERE { VALUES ?c { ${values} }
      ?c p:P2046 ?st . ?st psn:P2046/wikibase:quantityAmount ?m2 ; wikibase:rank ?rank . }`,
    flags: `SELECT ?c ?flag ?rank ?end WHERE { VALUES ?c { ${values} }
      ?c p:P41 ?st . ?st ps:P41 ?flag ; wikibase:rank ?rank . OPTIONAL { ?st pq:P582 ?end } }`,
    demonyms: `SELECT ?c ?demonym WHERE { VALUES ?c { ${values} }
      ?c wdt:P1549 ?demonym . FILTER(LANG(?demonym) = "en") }`,
    currencies: `SELECT ?c ?cur ?curLabel ?code WHERE { VALUES ?c { ${values} }
      ?c wdt:P38 ?cur . OPTIONAL { ?cur wdt:P498 ?code } ${label} }`,
  };

  const out: Record<string, Record<string, string>[]> = {};
  for (const [name, q] of Object.entries(queries)) {
    const rows = await sparql(q);
    // Flatten bindings to plain strings, shortening entity URIs to QIDs.
    out[name] = rows.map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.type === "uri" ? qid(v.value) : v.value])),
    );
    console.log(`  ${name}: ${rows.length} rows`);
  }
  await write(`${RAW}/wikidata.json`, JSON.stringify({ fetchedAt: new Date().toISOString(), ...out }, null, 1));
}

// ---------------------------------------------------------------- Fun facts
// Kept separate from the main Wikidata fetch so adding facts doesn't refresh everything else.
if (want("facts")) {
  console.log("Wikidata facts…");
  const values = entities.map((e) => `wd:${e.qid}`).join(" ");
  const rows = await sparql(`SELECT ?c ?highLabel ?hElev ?lowLabel ?lElev ?sideLabel ?code ?tld ?anthemLabel ?ll WHERE { VALUES ?c { ${values} }
    OPTIONAL { ?c wdt:P610 ?high . OPTIONAL { ?high p:P2044/psn:P2044/wikibase:quantityAmount ?hElev } }
    OPTIONAL { ?c wdt:P1589 ?low . OPTIONAL { ?low p:P2044/psn:P2044/wikibase:quantityAmount ?lElev } }
    OPTIONAL { ?c wdt:P1622 ?side } OPTIONAL { ?c wdt:P474 ?code }
    OPTIONAL { ?c wdt:P78 ?t . ?t rdfs:label ?tld . FILTER(LANG(?tld) = "en") }
    OPTIONAL { ?c wdt:P85 ?anthem }
    BIND(EXISTS { ?c wdt:P31 wd:Q123480 } AS ?ll)
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en" } }`);
  const flat = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.type === "uri" ? qid(v.value) : v.value])));
  await write(`${RAW}/facts.json`, JSON.stringify(flat, null, 1));
  // US states, for "about the size of Colorado" comparisons. Area is unit-normalised (m²).
  const states = await sparql(`SELECT ?sLabel (MAX(?a) AS ?area) (SAMPLE(?p) AS ?pop) WHERE { ?s wdt:P31 wd:Q35657 .
    ?s p:P2046/psn:P2046/wikibase:quantityAmount ?a . ?s p:P1082 ?ps . ?ps ps:P1082 ?p ; wikibase:rank wikibase:PreferredRank .
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en" } } GROUP BY ?s ?sLabel`);
  await write(`${RAW}/us-states.json`, JSON.stringify(states.map((r) => ({ name: r.sLabel!.value, km2: Math.round(Number(r.area!.value) / 1e6), pop: Number(r.pop!.value) })), null, 1));
  console.log(`  ${flat.length} rows`);
}

// ---------------------------------------------------------------- Glottolog
// Every language with the countries it's native to, and endangerment status (to leave out extinct ones).
if (want("glottolog")) {
  console.log(`Glottolog ${GLOTTOLOG_VERSION}…`);
  const base = `https://raw.githubusercontent.com/glottolog/glottolog-cldf/${GLOTTOLOG_VERSION}/cldf`;
  await mkdir(`${RAW}/glottolog`, { recursive: true });
  await download(`${base}/languages.csv`, `${RAW}/glottolog/languages.csv`);
  await download(`${base}/values.csv`, `${RAW}/glottolog/values.csv`);
}

// ---------------------------------------------------------------- Language names
// English names for ISO 639-3 codes: CLDR only names the larger languages.
if (want("langnames")) {
  console.log("Language names…");
  const rows = await sparql(`SELECT ?code (SAMPLE(?l) AS ?name) WHERE { ?lang wdt:P220 ?code ; rdfs:label ?l . FILTER(LANG(?l) = "en") } GROUP BY ?code`);
  await write(`${RAW}/iso639-names.json`, JSON.stringify(Object.fromEntries(rows.map((r) => [r.code!.value, r.name!.value]))));
  console.log(`  ${rows.length} names`);
}

// ---------------------------------------------------------------- Natural Earth
if (want("naturalearth")) {
  console.log(`Natural Earth ${NE_VERSION}…`);
  const file = "ne_10m_admin_0_map_units.geojson";
  await mkdir(`${RAW}/ne`, { recursive: true });
  await download(
    `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${NE_VERSION}/geojson/${file}`,
    `${RAW}/ne/${file}`,
  );
}

// ---------------------------------------------------------------- GeoNames
if (want("geonames")) {
  console.log("GeoNames cities15000…");
  const res = await fetch("https://download.geonames.org/export/dump/cities15000.zip", {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) throw new Error(`GeoNames ${res.status}`);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  await write(`${RAW}/cities15000.txt`, files["cities15000.txt"]!);
}

// ---------------------------------------------------------------- World Bank
if (want("worldbank")) {
  console.log("World Bank population…");
  const res = await fetch(
    "https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?format=json&mrnev=1&per_page=400",
  );
  if (!res.ok) throw new Error(`World Bank ${res.status}`);
  const [, rows] = (await res.json()) as [unknown, { countryiso3code: string; date: string; value: number | null }[]];
  const pop = rows
    .filter((r) => r.countryiso3code && r.value != null)
    .map((r) => ({ iso3: r.countryiso3code, year: Number(r.date), value: r.value }));
  await write(`${RAW}/worldbank-population.json`, JSON.stringify(pop));
  console.log(`  ${pop.length} countries`);
}

// ---------------------------------------------------------------- Unicode CLDR
if (want("cldr")) {
  console.log(`CLDR ${CLDR_VERSION}…`);
  const base = `https://raw.githubusercontent.com/unicode-org/cldr-json/${CLDR_VERSION}/cldr-json`;
  await download(`${base}/cldr-core/supplemental/territoryInfo.json`, `${RAW}/cldr/territoryInfo.json`);
  await download(`${base}/cldr-localenames-full/main/en/languages.json`, `${RAW}/cldr/languages.json`);
}

// ---------------------------------------------------------------- Ultimate Geography
// ---------------------------------------------------------------- CIA World Factbook (languages)
if (want("factbook")) {
  console.log("World Factbook…");
  // Factbook files are named by GEC (≈ FIPS 10-4) code, which Wikidata has as P901.
  const values = entities.map((e) => `wd:${e.qid}`).join(" ");
  const gec = new Map<string, string>();
  for (const r of await sparql(`SELECT ?c ?gec WHERE { VALUES ?c { ${values} } ?c wdt:P901 ?gec }`)) gec.set(qid(r.c!.value), r.gec!.value.toLowerCase());
  const tree = (await (await fetch(`https://api.github.com/repos/factbook/factbook.json/git/trees/${FACTBOOK_SHA}?recursive=1`, { headers: { "User-Agent": USER_AGENT } })).json()) as { tree: { path: string }[] };
  const pathOf = new Map(tree.tree.filter((t) => /^[a-z-]+\/[a-z]{2}\.json$/.test(t.path)).map((t) => [t.path.slice(-7, -5), t.path]));
  const out: Record<string, { text: string; note?: string }> = {};
  const history: Record<string, { background?: string; independence?: string }> = {};
  for (const e of entities) {
    const path = pathOf.get(gec.get(e.qid) ?? "");
    if (!path) continue;
    const res = await fetch(`https://raw.githubusercontent.com/factbook/factbook.json/${FACTBOOK_SHA}/${path}`, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) continue;
    const doc = (await res.json()) as any;
    const background = doc.Introduction?.Background?.text, independence = doc.Government?.Independence?.text;
    if (background || independence) history[e.id] = { background, independence };
    const langs = doc["People and Society"]?.Languages;
    const text = langs?.Languages?.text ?? langs?.text;
    if (text) out[e.id] = { text, ...(typeof langs?.note === "string" ? { note: langs.note } : {}) };
  }
  await write(`${RAW}/factbook-languages.json`, JSON.stringify(out, null, 1));
  await write(`${RAW}/factbook-history.json`, JSON.stringify(history, null, 1));
  console.log(`  ${Object.keys(out).length} countries with language data`);
}

if (want("ug")) {
  console.log(`Ultimate Geography ${UG_VERSION}…`);
  await mkdir(`${RAW}/ug`, { recursive: true });
  for (const f of ["main", "capital", "capital_hint", "capital_info", "country_info", "flag_similarity", "guid"]) {
    await download(
      `https://raw.githubusercontent.com/anki-geo/ultimate-geography/${UG_VERSION}/src/data/${f}.csv`,
      `${RAW}/ug/${f}.csv`,
    );
  }
}

// ---------------------------------------------------------------- Flags (Commons)
if (want("flags")) {
  console.log("Flags from Wikimedia Commons…");
  const wd = await readJson(`${RAW}/wikidata.json`);
  const { pickFlagFile } = await import("./lib/resolve");
  const overrides = parse(await readText("data/overrides.yaml")) ?? {};
  await mkdir(`${RAW}/flags`, { recursive: true });
  const manifest: Record<string, string> = {};
  const manifestPath = `${RAW}/flags/manifest.json`;
  const prevManifest: Record<string, string> = (await exists(manifestPath))
    ? await readJson(manifestPath)
    : {};
  for (const e of entities) {
    const file = overrides.entities?.[e.id]?.flagFile ?? pickFlagFile(wd.flags, e.qid);
    if (!file) {
      console.warn(`  ! no flag for ${e.id}`);
      continue;
    }
    manifest[e.id] = file;
    const dest = `${RAW}/flags/${e.id}.svg`;
    if (prevManifest[e.id] === file && (await exists(dest))) continue; // unchanged
    await download(`https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}`, dest);
    await sleep(150); // be polite to Commons
  }
  await write(manifestPath, JSON.stringify(manifest, null, 1));
  console.log(`  ${Object.keys(manifest).length} flags`);
}

console.log("done");
