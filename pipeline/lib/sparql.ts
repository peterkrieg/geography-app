import { sleep } from "./fs";
const ENDPOINT = "https://query.wikidata.org/sparql";
export const USER_AGENT = "geography-srs-data-pipeline/0.1 (open-source)";

export type Binding = Record<string, { type: string; value: string; "xml:lang"?: string; datatype?: string }>;

export async function sparql(query: string, attempt = 1): Promise<Binding[]> {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/sparql-results+json",
      "User-Agent": USER_AGENT,
    },
    body: new URLSearchParams({ query }),
  });
  if (res.status === 429 || res.status >= 500) {
    if (attempt > 4) throw new Error(`SPARQL failed after retries: ${res.status}`);
    const wait = Number(res.headers.get("retry-after") ?? 5 * attempt) * 1000;
    console.warn(`  SPARQL ${res.status}, retrying in ${wait / 1000}s`);
    await sleep(wait);
    return sparql(query, attempt + 1);
  }
  if (!res.ok) throw new Error(`SPARQL ${res.status}: ${(await res.text()).slice(0, 500)}`);
  const json = (await res.json()) as { results: { bindings: Binding[] } };
  return json.results.bindings;
}

export const qid = (uri: string) => uri.replace("http://www.wikidata.org/entity/", "");
