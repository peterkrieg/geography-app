/**
 * Rules for picking the *current* value out of Wikidata's statement history.
 * Wikidata keeps old capitals, old flags and every population estimate ever made,
 * each with a rank (preferred / normal / deprecated) and optional end date.
 */
type Row = Record<string, string | undefined>;

const PREFERRED = "http://wikiba.se/ontology#PreferredRank";
const DEPRECATED = "http://wikiba.se/ontology#DeprecatedRank";

const isCurrent = (r: Row) => !r.end && r.rank !== DEPRECATED;
const forEntity = (rows: Row[], qid: string) => rows.filter((r) => r.c === qid);
/** Preferred-rank rows if any exist, otherwise all current rows. */
function best(rows: Row[]): Row[] {
  const cur = rows.filter(isCurrent);
  const pref = cur.filter((r) => r.rank === PREFERRED);
  return pref.length ? pref : cur;
}

/** "Point(lon lat)" → [lon, lat] */
export function parsePoint(wkt?: string): [number, number] | undefined {
  const m = wkt?.match(/Point\(([-\d.eE]+) ([-\d.eE]+)\)/);
  return m ? [round(Number(m[1]), 4), round(Number(m[2]), 4)] : undefined;
}
export const round = (n: number, dp = 0) => Math.round(n * 10 ** dp) / 10 ** dp;

export function pickFlagFile(rows: Row[], qid: string): string | undefined {
  // Historic flags are usually ranked normal with an end date, but not always;
  // filenames with a year range are a reliable second signal.
  const historic = /\(\d{4}\s*[–—-]/;
  const candidates = best(forEntity(rows, qid)).filter((r) => {
    const name = decodeURIComponent(r.flag!.split("/").pop()!);
    return !historic.test(name) && !/^(war|civil|imperial)/i.test(name) && !/\((civil|state|reverse|digital|pantone)\)/i.test(name);
  });
  const url = candidates[0]?.flag ?? best(forEntity(rows, qid))[0]?.flag;
  return url ? decodeURIComponent(url.split("/").pop()!) : undefined;
}

export interface CapitalCandidate {
  name: string;
  coord?: [number, number];
  role?: string;
  preferred: boolean;
}
export function pickCapitals(rows: Row[], qid: string): CapitalCandidate[] {
  const cur = forEntity(rows, qid).filter(isCurrent);
  const seen = new Map<string, CapitalCandidate>();
  for (const r of cur) {
    const name = r.capLabel!;
    const prev = seen.get(name);
    const cand: CapitalCandidate = {
      name,
      coord: parsePoint(r.coord),
      role: r.roleLabel,
      preferred: r.rank === PREFERRED || !!prev?.preferred,
    };
    seen.set(name, { ...prev, ...cand, coord: cand.coord ?? prev?.coord });
  }
  return [...seen.values()].sort((a, b) => Number(b.preferred) - Number(a.preferred));
}

export function pickPopulation(rows: Row[], qid: string): { value: number; year?: number } | undefined {
  const cur = forEntity(rows, qid).filter((r) => r.rank !== DEPRECATED);
  // Most recent estimate wins; preferred rank breaks ties.
  cur.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || Number(b.rank === PREFERRED) - Number(a.rank === PREFERRED));
  const r = cur[0];
  if (!r) return undefined;
  return { value: Math.round(Number(r.pop)), year: r.date ? Number(r.date.slice(0, 4)) : undefined };
}

export function pickAreaKm2(rows: Row[], qid: string): number | undefined {
  const r = best(forEntity(rows, qid))[0];
  if (!r) return undefined;
  const km2 = Number(r.m2) / 1e6;
  return km2 < 10 ? Math.round(km2 * 100) / 100 : Math.round(km2); // Vatican City is 0.49 km²
}
