import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, type CardRow } from "../lib/api";
import { useCatalog, useWorld } from "../lib/data";
import { WorldMap } from "../components/WorldMap";
import { CountryFacts } from "../components/CountryFacts";
import { Flag } from "../components/Flag";
import { normalize } from "../lib/answer";

export function Explore({ signedIn }: { signedIn: boolean }) {
  const { data: catalog } = useCatalog();
  const { data: world } = useWorld();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("c");
  const [query, setQuery] = useState("");
  const [showProgress, setShowProgress] = useState(false);
  const cards = useQuery({ queryKey: ["cards"], queryFn: () => api<{ cards: CardRow[] }>("/cards"), enabled: signedIn });

  const select = (id: string | null) => setParams(id ? { c: id } : {}, { replace: true });
  const selected = selectedId ? catalog?.byId.get(selectedId) : undefined;

  const learned = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of cards.data?.cards ?? []) if (r.card_type === "locate" || r.card_type === "identify") m.set(r.entity_id, Math.max(m.get(r.entity_id) ?? 0, r.stability));
    return m;
  }, [cards.data]);

  const results = useMemo(() => {
    const q = normalize(query);
    if (!catalog || q.length < 1) return [];
    return catalog.countries.filter((c) => [c.name, ...c.aliases, ...(c.capital?.answers ?? [])].some((n) => normalize(n).includes(q))).slice(0, 8);
  }, [catalog, query]);

  if (!catalog || !world) return <div className="p-8 text-center text-slate-500">Loading map…</div>;

  return (
    <div className="mx-auto max-w-7xl px-3 py-4 sm:px-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm">
          <input className="input" placeholder="Search countries or capitals…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {results.length > 0 && (
            <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
              {results.map((c) => (
                <li key={c.id}>
                  <button className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800" onClick={() => { select(c.id); setQuery(""); }}>
                    <Flag country={c} height={14} /> {c.name} <span className="text-xs text-slate-500">{c.capital?.answers[0]}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {signedIn && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={showProgress} onChange={(e) => setShowProgress(e.target.checked)} /> Colour by how well I know each location
          </label>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <WorldMap
          world={world}
          className="aspect-[96/50] w-full"
          showTitles
          focusUnits={selected?.map.units ?? []}
          focusKey={selected?.id ?? "world"}
          focusPad={1.2}
          onUnitClick={(p) => { const id = p.e ?? p.o; if (id) select(id); }}
          onMarkerClick={(id) => select(id)}
          markers={catalog.countries.filter((c) => c.map.tiny).map((c) => ({ id: c.id, coord: c.map.label, title: c.name, className: c.id === selected?.id ? "target" : undefined }))}
          pins={selected?.capital?.coord ? [{ coord: selected.capital.coord, label: selected.capital.answers[0] }] : []}
          unitClass={(p) => {
            const id = p.e ?? p.o;
            if (selected && (p.e === selected.id || selected.map.units.includes(p.u))) return "target";
            if (!showProgress || !id) return undefined;
            const s = learned.get(id) ?? 0;
            return s >= 21 ? "learned-3" : s >= 3 ? "learned-2" : s > 0 ? "learned-1" : undefined;
          }}
        />
        <aside className="card max-h-[80vh] overflow-y-auto p-5">
          {selected ? (
            <CountryFacts country={selected} catalog={catalog} onSelect={select} signedIn={signedIn} />
          ) : (
            <div className="text-sm text-slate-500">
              <h2 className="mb-2 text-lg font-semibold text-slate-900 dark:text-white">Explore</h2>
              <p>Click any country, or search, to see its flag, capital, languages, population and largest cities.</p>
              <p className="mt-3">{catalog.countries.length} countries and territories · data built {new Date(catalog.meta.builtAt).toLocaleDateString()}</p>
            </div>
          )}
        </aside>
      </div>
      <p className="mt-4 text-xs text-slate-400">
        Sources: {Object.values(catalog.meta.sources).join(" · ")}.
      </p>
    </div>
  );
}
