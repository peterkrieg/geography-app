# Geo

Learn every country's location, capital, flag and official languages with spaced repetition.
Live at **https://geo.peterkrieg.com**.

- Interactive cards: click countries on a zoomable map, name highlighted countries, type capitals
  (with typo tolerance and "trap" explanations), pick flags from real look-alikes, choose official languages.
- FSRS scheduling ([ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs)), auto-graded with a manual override.
- Memory hooks: curated mnemonics (`data/hooks.yaml`) plus each learner's own.
- Import an Anki *Ultimate Geography* collection; the review history is replayed through FSRS in the browser.

## Stack

React + TypeScript + Vite, served by a Cloudflare Worker (Hono API, static assets) with D1 (SQLite)
and Better Auth (email/password + Google). Tooling runs on [nub](https://nubjs.com).

```
src/            React app (src/shared is also used by the worker and pipeline)
worker/         Hono API, Better Auth, D1 schema
pipeline/       data fetch + build scripts
data/           curated inputs: entities.yaml, overrides.yaml, hooks.yaml (+ CHANGES.md, WARNINGS.txt)
public/data/    generated: countries.json, world.topo.json, flags/  (committed)
migrations/     D1 migrations (drizzle-kit)
```

## Development

```sh
nub install
nub run db:migrate:local
cp .dev.vars.example .dev.vars   # set BETTER_AUTH_SECRET
nub run dev                      # http://localhost:5173
```

## Data

| Data | Source | How |
|---|---|---|
| Capitals, population, area, flags (file names), demonym, currency | Wikidata | SPARQL |
| Languages: official status, share who speak it | Unicode CLDR | JSON release on GitHub |
| Languages: mother-tongue share | CIA World Factbook (final edition, 2026) | factbook.json mirror, pinned commit |
| Names of smaller languages | Wikidata (ISO 639-3) | SPARQL |
| Number of living native languages | Glottolog | CLDF release on GitHub |
| Highest/lowest point, driving side, dialling code, anthem | Wikidata | SPARQL |
| Pronunciations | Wikipedia (respellings), VOA Pronunciation Guide, Wikimedia Commons (recordings) | pipeline/pronunciations.ts |
| Population (preferred) | World Bank | REST API |
| Shapes | Natural Earth 1:10m map units v5.1.2 | GeoJSON release on GitHub |
| Largest cities | GeoNames `cities15000` | bulk download |
| Flag SVGs | Wikimedia Commons | file names from Wikidata |
| Capital hints, flag look-alike notes, Anki GUIDs | Ultimate Geography v5.3 (public domain) | CSV on GitHub |

```sh
nub run data:update   # fetch everything into data/raw (gitignored), then build public/data
nub run data:build    # rebuild from cached raw data
```

`data/overrides.yaml` always wins over upstream data (multiple capitals, language corrections,
answer aliases, capital traps, flag look-alike groups). Every build writes `data/CHANGES.md`:
changes to quiz facts are listed separately for review. A GitHub Action runs the update quarterly
and opens a pull request.

## Deploy

```sh
nub run db:migrate:remote
nub run deploy
```

Secrets (`wrangler secret put`): `BETTER_AUTH_SECRET`, and optionally `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
(redirect URI `https://geo.peterkrieg.com/api/auth/callback/google`).

## Licences

Code: MIT. Data: Wikidata (CC0), Natural Earth (public domain), GeoNames (CC BY 4.0),
World Bank (CC BY 4.0), Unicode CLDR (Unicode License), CIA World Factbook (public domain), Glottolog (CC BY 4.0), Ultimate Geography (public domain),
flags from Wikimedia Commons (mostly public domain; see `flag.source` per country).
