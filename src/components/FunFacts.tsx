import type { Country } from "../shared/data-types";
import type { Catalog } from "../lib/data";

const ord = (n: number) => n + (["th", "st", "nd", "rd"][(n % 100 - 20) % 10] ?? ["th", "st", "nd", "rd"][n % 100] ?? "th");
/** Elevations in feet, metres on hover. */
const elev = (m: number) => <span title={`${m.toLocaleString()} m`}>{Math.round(m * 3.28084).toLocaleString()} ft</span>;

/** "Did you know" trivia: geography, rankings and everyday oddities. */
export function FunFacts({ country: c, catalog }: { country: Country; catalog: Catalog }) {
  const f = c.facts ?? {};
  const peers = catalog.countries.filter((x) => x.pack === "core");
  const n = peers.length;
  const densityOf = (x: Country) => (x.population?.value && x.areaKm2 ? x.population.value / x.areaKm2 : undefined);
  /** 1 = biggest. Undefined for territories (they aren't ranked against countries). */
  const rank = (val: (x: Country) => number | undefined) => {
    const v = val(c);
    if (v == null || c.pack !== "core") return undefined;
    return peers.filter((x) => (val(x) ?? 0) > v).length + 1;
  };
  const areaRank = rank((x) => x.areaKm2);
  const popRank = rank((x) => x.population?.value);
  const densityRank = rank(densityOf);
  const density = densityOf(c);
  const perKm2 = density == null ? "" : `${density < 10 ? density.toFixed(1) : Math.round(density).toLocaleString()} people/km²`;
  // Only rankings worth remembering: the top or bottom ten.
  const notable: string[] = [];
  if (areaRank && areaRank <= 10) notable.push(areaRank === 1 ? "The largest country in the world" : `${ord(areaRank)} largest country in the world`);
  if (areaRank && areaRank > n - 10) notable.push(areaRank === n ? "The smallest country in the world" : "One of the 10 smallest countries");
  if (popRank && popRank <= 10) notable.push(popRank === 1 ? "The most populous country" : `${ord(popRank)} most populous country`);
  if (popRank && popRank > n - 10) notable.push("One of the 10 least populated countries");
  if (densityRank && densityRank <= 10) notable.push(densityRank === 1 ? `The most densely populated country in the world (${perKm2})` : `One of the most crowded countries (${perKm2})`);
  if (densityRank && densityRank > n - 10) notable.push(densityRank === n ? `The most sparsely populated country in the world (${perKm2})` : `One of the emptiest countries (${perKm2})`);

  const rows: [string, React.ReactNode][] = [];
  if (f.sizeLike) rows.push(["📐", <span title={c.areaKm2 ? `${c.areaKm2.toLocaleString()} km² (${Math.round(c.areaKm2 / 2.58999).toLocaleString()} sq mi)` : undefined}>{f.sizeLike}</span>]);
  if (f.peopleLike) rows.push(["👥", <span title={c.population ? `${c.population.value.toLocaleString()} people` : undefined}>{f.peopleLike}</span>]);
  for (const t of notable) rows.push(["🏆", <>{t}</>]);
  if (f.highest) rows.push(["⛰️", <>Highest point: <b>{f.highest.name}</b>, {elev(f.highest.m)}</>]);
  if (f.lowest) rows.push(["⬇️", <>Lowest point: <b>{f.lowest.name}</b>, {elev(f.lowest.m)} (below sea level)</>]);
  if (f.crosses?.length) rows.push(["🌐", <>Crosses the {list(f.crosses)}</>]);
  if (f.landlocked) rows.push(["🔒", <><b>Landlocked</b>: no coastline</>]);
  else if (c.pack === "core" && !c.neighbors.length) rows.push(["🏝️", <>No land borders with any country</>]);
  if (f.nativeLanguages && f.nativeLanguages.total > 1)
    rows.push(["🗣️", <span title="Living languages native to the country, as counted by linguists (Glottolog). Closely related varieties count separately, so totals can run higher than in other sources.">
      <b>{f.nativeLanguages.total.toLocaleString()}</b> living languages native here{f.nativeLanguages.endangered > 0 && <>, {f.nativeLanguages.endangered.toLocaleString()} of them endangered</>}
    </span>]);
  if (f.drives) rows.push(["🚗", <>Drives on the <b>{f.drives}</b></>]);
  if (f.anthem) rows.push(["🎵", <>Anthem: <i>{f.anthem}</i></>]);
  if (f.callingCode || f.tld) rows.push(["📞", <>{f.callingCode && <>Dialling code {f.callingCode}</>}{f.callingCode && f.tld && " · "}{f.tld && <>web domain {f.tld}</>}</>]);
  if (!rows.length) return null;

  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">Did you know</h3>
      <ul className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        {rows.map(([icon, text], i) => (
          <li key={i} className="flex gap-2">
            <span aria-hidden className="w-5 shrink-0 text-center">{icon}</span>
            <span className="text-slate-700 dark:text-slate-300">{text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const list = (xs: string[]) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
