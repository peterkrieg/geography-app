/**
 * One-off: generates data/entities.yaml (the curated list of quiz entities).
 * After the first run, entities.yaml is hand-maintained; re-running overwrites it.
 */
import { write } from "./lib/fs";
import { stringify } from "yaml";
import { sparql, qid } from "./lib/sparql";

const UN_MEMBERS = `
SELECT ?c ?cLabel ?iso3 WHERE {
  ?c p:P463 ?st . ?st ps:P463 wd:Q1065 . FILTER NOT EXISTS { ?st pq:P582 ?end }
  ?c wdt:P31 wd:Q3624078 .
  OPTIONAL { ?c wdt:P298 ?iso3 }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`;

type E = { id: string; qid: string; name: string; pack: string; kind: string; parent?: string };

// The UN member item is sometimes the wider realm; use the country item (better data) instead.
const REALM_TO_COUNTRY: Record<string, Omit<E, "pack" | "kind">> = {
  Q756617: { id: "DNK", qid: "Q35", name: "Denmark" },
  Q29999: { id: "NLD", qid: "Q55", name: "Netherlands" },
};

const rows = await sparql(UN_MEMBERS);
const byQid = new Map<string, E>();
for (const r of rows) {
  const q = qid(r.c!.value);
  const base = REALM_TO_COUNTRY[q] ?? { id: r.iso3?.value ?? "", qid: q, name: r.cLabel!.value };
  if (!base.id) throw new Error(`no ISO3 for ${q} ${r.cLabel?.value}`);
  byQid.set(q, { ...base, pack: "core", kind: "sovereign" });
}
const core = [...byQid.values()];
if (core.length !== 193) throw new Error(`expected 193 UN members, got ${core.length}`);

core.push(
  { id: "VAT", qid: "Q237", name: "Vatican City", pack: "core", kind: "observer" },
  { id: "PSE", qid: "Q219060", name: "Palestine", pack: "core", kind: "observer" },
  { id: "TWN", qid: "Q865", name: "Taiwan", pack: "core", kind: "partially-recognized" },
  { id: "XKX", qid: "Q1246", name: "Kosovo", pack: "core", kind: "partially-recognized" },
);

const t = (id: string, q: string, name: string, parent: string, kind = "territory"): E => ({
  id, qid: q, name, pack: "territories", kind, parent,
});
const territories: E[] = [
  t("GB-ENG", "Q21", "England", "GBR", "constituent"),
  t("GB-SCT", "Q22", "Scotland", "GBR", "constituent"),
  t("GB-WLS", "Q25", "Wales", "GBR", "constituent"),
  t("GB-NIR", "Q26", "Northern Ireland", "GBR", "constituent"),
  t("GRL", "Q223", "Greenland", "DNK"),
  t("FRO", "Q4628", "Faroe Islands", "DNK"),
  t("PRI", "Q1183", "Puerto Rico", "USA"),
  t("GUM", "Q16635", "Guam", "USA"),
  t("VIR", "Q11703", "United States Virgin Islands", "USA"),
  t("ASM", "Q16641", "American Samoa", "USA"),
  t("MNP", "Q16644", "Northern Mariana Islands", "USA"),
  t("HKG", "Q8646", "Hong Kong", "CHN"),
  t("MAC", "Q14773", "Macau", "CHN"),
  t("ESH", "Q6250", "Western Sahara", "MAR", "disputed"),
  t("GUF", "Q3769", "French Guiana", "FRA"),
  t("NCL", "Q33788", "New Caledonia", "FRA"),
  t("PYF", "Q30971", "French Polynesia", "FRA"),
  t("BMU", "Q23635", "Bermuda", "GBR"),
  t("FLK", "Q9648", "Falkland Islands", "GBR"),
  t("GIB", "Q1410", "Gibraltar", "GBR"),
  t("CYM", "Q5785", "Cayman Islands", "GBR"),
  t("ABW", "Q21203", "Aruba", "NLD"),
  t("CUW", "Q25279", "Curaçao", "NLD"),
  t("COK", "Q26988", "Cook Islands", "NZL"),
  t("NIU", "Q34020", "Niue", "NZL"),
];

const all = [...core.sort((a, b) => a.name.localeCompare(b.name)), ...territories];
const header = `# Quiz entities. Hand-maintained: add/remove entities here, then run \`nub run data:update\`.
# id: ISO 3166-1 alpha-3 (XKX for Kosovo; ISO 3166-2 for UK nations). Card history is keyed on id: never rename one.
# pack: core | territories   kind: sovereign | observer | partially-recognized | constituent | territory | disputed
`;
await write("data/entities.yaml", header + stringify(all, { lineWidth: 0 }));
console.log(`wrote ${all.length} entities`);
