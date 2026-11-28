import type { Country, Fact } from "../shared/data-types";
import type { Catalog } from "../lib/data";
import { fmtNum } from "../lib/data";
import { Flag } from "./Flag";
import { HookPanel } from "./HookPanel";

/** Everything we know about one country. Used in Explore and after answering a card. */
export function CountryFacts({
  country: c, catalog, onSelect, facts = ["location", "capital", "flag", "languages"], signedIn, compact,
}: {
  country: Country;
  catalog: Catalog;
  onSelect?: (id: string) => void;
  facts?: Fact[];
  signedIn?: boolean;
  compact?: boolean;
}) {
  const parent = c.parent ? catalog.byId.get(c.parent) : undefined;
  const maxCity = c.cities[0]?.population ?? 1;
  return (
    <div className="space-y-4">
      {!compact && (
        <div className="flex items-start gap-4">
          <Flag country={c} height={64} />
          <div>
            <h2 className="text-2xl font-bold">{c.name}</h2>
            <p className="text-sm text-slate-500">
              {c.subregion}
              {parent && <> · {c.kind === "constituent" ? "part of" : "territory of"} <LinkBtn id={parent.id} name={parent.name} onSelect={onSelect} /></>}
            </p>
          </div>
        </div>
      )}
      {c.note && <p className="text-sm text-slate-600 dark:text-slate-400">{c.note}</p>}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
        <Stat label="Capital" value={c.capital ? c.capital.answers.slice(0, c.capital.answers.length > 2 ? 3 : 2).join(" / ") : "—"} />
        <Stat label="Population" value={fmtNum(c.population?.value)} sub={c.population?.year ? `${c.population.year} · ${c.population.source}` : undefined} />
        <Stat label="Area" value={c.areaKm2 ? `${c.areaKm2.toLocaleString()} km²` : "—"} />
        <Stat label={c.languages.official.length > 1 ? "Official languages" : "Official language"} value={c.languages.official.map((l) => l.name).join(", ") || "—"} wide />
        {c.currency && <Stat label="Currency" value={`${c.currency.name}${c.currency.code ? ` (${c.currency.code})` : ""}`} />}
        {c.demonym && <Stat label="Demonym" value={c.demonym} />}
      </dl>
      {c.capital?.note && <p className="text-xs text-slate-500">{c.capital.note}</p>}
      {c.languages.note && <p className="text-xs text-slate-500">{c.languages.note}</p>}

      {c.cities.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">Largest cities</h3>
          <ul className="space-y-1">
            {c.cities.slice(0, compact ? 5 : 10).map((city) => (
              <li key={city.name} className="flex items-center gap-2 text-sm">
                <span className="w-32 shrink-0 truncate">{city.name}</span>
                <span className="h-2 rounded-full bg-cyan-600/70" style={{ width: `${Math.max(2, (city.population / maxCity) * 60)}%` }} />
                <span className="text-xs text-slate-500 tabular-nums">{fmtNum(city.population)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-slate-400">City-proper populations from GeoNames.</p>
        </div>
      )}

      {c.neighbors.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">Borders</h3>
          <div className="flex flex-wrap gap-1.5">
            {c.neighbors.map((id) => {
              const n = catalog.byId.get(id);
              return n ? (
                <button key={id} onClick={() => onSelect?.(id)} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 px-2 py-0.5 text-xs hover:border-cyan-500 dark:border-slate-700">
                  <Flag country={n} height={11} className="ring-0 shadow-none" /> {n.name}
                </button>
              ) : null;
            })}
          </div>
        </div>
      )}

      {c.flag && c.flag.similar.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">Flag look-alikes</h3>
          <div className="flex flex-wrap gap-3">
            {c.flag.similar.map((s) => {
              const o = catalog.byId.get(s.id);
              return o ? (
                <button key={s.id} onClick={() => onSelect?.(s.id)} className="flex max-w-56 items-start gap-2 text-left text-xs">
                  <Flag country={o} height={26} />
                  <span><b>{o.name}</b>{s.note ? <span className="text-slate-500">: {s.note}</span> : null}</span>
                </button>
              ) : null;
            })}
          </div>
        </div>
      )}

      {signedIn && (
        <div className="space-y-3">
          {facts.map((f) => (c.hooks[f]?.length || signedIn ? (
            <div key={f}>
              <h3 className="mb-1.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">Memory hooks · {f}</h3>
              <HookPanel country={c} fact={f} />
            </div>
          ) : null))}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, sub, wide }: { label: string; value: string; sub?: string; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2" : ""}>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="font-medium">{value}</dd>
      {sub && <dd className="text-[11px] text-slate-400">{sub}</dd>}
    </div>
  );
}

function LinkBtn({ id, name, onSelect }: { id: string; name: string; onSelect?: (id: string) => void }) {
  return onSelect ? <button className="underline hover:text-cyan-700" onClick={() => onSelect(id)}>{name}</button> : <>{name}</>;
}
