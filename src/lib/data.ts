import { useQuery } from "@tanstack/react-query";
import type { Topology } from "topojson-specification";
import type { CountriesFile, Country } from "../shared/data-types";

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

export interface Catalog { countries: Country[]; byId: Map<string, Country>; meta: CountriesFile["meta"] }

export function useCatalog() {
  return useQuery({
    queryKey: ["catalog"],
    queryFn: async (): Promise<Catalog> => {
      const f = await getJson<CountriesFile>("/data/countries.json");
      return { countries: f.countries, byId: new Map(f.countries.map((c) => [c.id, c])), meta: f.meta };
    },
    staleTime: Infinity,
  });
}

export function useWorld() {
  return useQuery({ queryKey: ["world"], queryFn: () => getJson<Topology>("/data/world.topo.json"), staleTime: Infinity });
}

export const flagUrl = (c: Country) => (c.flag ? `/data/${c.flag.file}` : "");

export const fmtNum = (n?: number) =>
  n == null ? "—" : n >= 1e9 ? `${(n / 1e9).toFixed(2)} billion` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} million` : n.toLocaleString();
