/**
 * English pronunciations for every country and capital name.
 * Run: nub run data:audio   (needs ffmpeg; re-runs only fetch what's missing)
 *
 * For each name:
 *   respelling / IPA   the first {{respell}} / {{IPAc-en}} in the English Wikipedia article's lead.
 *                      These follow the major pronunciation dictionaries (Longman, Cambridge, Merriam-Webster).
 *   audio              a real recording, best first:
 *                        1. VOA Pronunciation Guide (professional broadcasters; US government work, public domain)
 *                        2. Wikimedia Commons English recordings (Wiktionary "En-us-…", then Lingua Libre "LL-Q1860 (eng)-…")
 *                      transcoded to small mono MP3s in public/data/audio/ with silence trimmed and loudness evened out.
 *
 * Writes data/pronunciations.json (committed; merged into countries.json by build.ts) and
 * public/data/audio/CREDITS.md (Commons recordings are mostly CC BY-SA and need attribution).
 */
import { parse } from "yaml";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { readText, readJson, write, exists, sleep } from "./lib/fs";
import { sparql, qid, USER_AGENT } from "./lib/sparql";
import type { EntityDef } from "./lib/types";
import type { Pron } from "../src/shared/data-types";

const RAW = "data/raw/audio";
const OUT = "public/data/audio";
const MANIFEST = "data/pronunciations.json";
await mkdir(RAW, { recursive: true });
await mkdir(OUT, { recursive: true });

const entities = parse(await readText("data/entities.yaml")) as EntityDef[];
const countries = (await readJson("public/data/countries.json")).countries as { id: string; qid: string; name: string; capital: null | { answers: string[] } }[];
const wd = await readJson("data/raw/wikidata.json");
const previous: Record<string, { name?: Pron; capital?: Pron }> = (await exists(MANIFEST)) ? await readJson(MANIFEST) : {};

const get = async (url: string, tries = 3): Promise<Response> => {
  for (let i = 1; ; i++) {
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    if (res.ok || i >= tries || (res.status !== 429 && res.status < 500)) return res;
    // Wikimedia's file servers throttle bursts: honour Retry-After, else back off steadily.
    await sleep(Math.max(Number(res.headers.get("retry-after") ?? 0) * 1000, 10_000 * i));
  }
};
/** JSON from a Wikimedia API, backing off when throttled ("You are making too many requests"). */
async function getJson<T = any>(url: string): Promise<T> {
  for (let i = 1; ; i++) {
    const res = await get(url);
    const text = await res.text();
    try { return JSON.parse(text) as T; } catch {
      if (i >= 6) throw new Error(`Not JSON after retries: ${url}\n${text.slice(0, 120)}`);
      await sleep(5000 * i);
    }
  }
}
const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’']/g, "'").trim();
const slug = (s: string) => fold(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// ---------------------------------------------------------------- English Wikipedia titles
const capitalQid = new Map<string, string>(); // `${entityQid}|${capitalName}` → capital QID
for (const r of wd.capitals) capitalQid.set(`${r.c}|${r.capLabel}`, r.cap);
const wanted: { id: string; field: "name" | "capital"; text: string; qid?: string }[] = [];
for (const c of countries) {
  wanted.push({ id: c.id, field: "name", text: c.name, qid: c.qid });
  const cap = c.capital?.answers[0];
  if (cap) wanted.push({ id: c.id, field: "capital", text: cap, qid: capitalQid.get(`${c.qid}|${cap}`) });
}
const qids = [...new Set(wanted.map((w) => w.qid).filter(Boolean))] as string[];
const enTitle = new Map<string, string>();
for (let i = 0; i < qids.length; i += 200) {
  const rows = await sparql(`SELECT ?item ?title WHERE { VALUES ?item { ${qids.slice(i, i + 200).map((q) => `wd:${q}`).join(" ")} }
    ?a schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?title }`);
  for (const r of rows) enTitle.set(qid(r.item!.value), r.title!.value);
}

/** First {{respell}} and {{IPAc-en}} in an article's lead section. */
async function wikiPronunciation(title: string): Promise<{ respell?: string; ipa?: string }> {
  const url = `https://en.wikipedia.org/w/api.php?action=parse&format=json&prop=wikitext&section=0&redirects=1&page=${encodeURIComponent(title)}`;
  const json = await getJson<{ parse?: { wikitext: { "*": string } } }>(url);
  const text = json.parse?.wikitext["*"] ?? "";
  const out: { respell?: string; ipa?: string } = {};
  const respell = text.match(/\{\{\s*respell\s*\|([^}]+)\}\}/i);
  if (respell) out.respell = respell[1]!.split("|").filter((p) => !p.includes("=")).map((p) => p.trim()).join("-").replace(/-?_-?/g, " ");
  const ipac = text.match(/\{\{\s*IPAc-en\s*\|([^}]+)\}\}/i);
  if (ipac) {
    // Positional params are sound fragments; labels like "US", "UK", "local", "also" and k=v params aren't.
    const LABELS = /^(us|uk|ca|au|nz|ie|local|also|or|pron|lang|audio|icon|uk-pron|us-pron)$/i;
    const parts = ipac[1]!.split("|").map((p) => p.trim()).filter((p) => p && !p.includes("=") && !LABELS.test(p));
    const ipa = parts.join("").split(/[;,]/)[0]!.replace(/\s+/g, " ").trim();
    if (ipa) out.ipa = `/${ipa}/`;
  }
  return out;
}

// ---------------------------------------------------------------- recordings
async function voa(name: string): Promise<{ url: string; respell: string } | undefined> {
  const html = await (await get(`https://pronounce.voanews.com/searchresults.php?keywords=${encodeURIComponent(fold(name))}`)).text();
  for (const m of html.matchAll(/href="\/sounds\/(\d+)\.mp3" title="([^"]+)"[\s\S]*?<td><strong>[\s\S]*?<\/td>\s*<td>([\s\S]*?)<\/td>/g)) {
    if (fold(m[2]!.replace(/&amp;/g, "&")) === fold(name)) {
      const respell = m[3]!.replace(/<[^>]+>|&nbsp;/g, " ").replace(/\s+/g, " ").replace(/\s*-\s*/g, "-").trim();
      return { url: `https://pronounce.voanews.com/sounds/${m[1]}.mp3`, respell };
    }
  }
}

interface CommonsFile { title: string; url: string; artist: string; license: string }
async function commons(name: string): Promise<CommonsFile | undefined> {
  const found: string[] = [];
  for (const v of new Set([name, name.normalize("NFKD").replace(/[̀-ͯ]/g, "")])) {
    const q = `intitle:"${v}" intitle:/(En-(us|uk|gb|au|ca|nz)-|\\(eng\\))/`;
    const url = `https://commons.wikimedia.org/w/api.php?action=query&list=search&srnamespace=6&srlimit=20&format=json&srsearch=${encodeURIComponent(q)}`;
    const json = await getJson<{ query?: { search: { title: string }[] } }>(url);
    for (const { title } of json.query?.search ?? []) {
      const base = title.replace(/^File:(En-[a-z]{2}-|LL-Q1860 \(eng\)-[^-]+-)/, "").replace(/(-\d)?\.(ogg|oga|wav|mp3|flac)$/i, "").replace(/_/g, " ");
      if (fold(base) === fold(name)) found.push(title);
    }
    await sleep(500);
  }
  // Wiktionary US/UK recordings first (usually clean), then Lingua Libre.
  const rank = (t: string) => (/^File:En-us-/.test(t) ? 0 : /^File:En-(uk|gb)-/.test(t) ? 1 : /^File:En-/.test(t) ? 2 : 3);
  const title = [...new Set(found)].sort((a, b) => rank(a) - rank(b))[0];
  if (!title) return;
  const info = `https://commons.wikimedia.org/w/api.php?action=query&prop=imageinfo&iiprop=url|extmetadata&format=json&titles=${encodeURIComponent(title)}`;
  const page = Object.values((await getJson(info)).query.pages)[0] as any;
  const ii = page?.imageinfo?.[0];
  if (!ii) return;
  const strip = (s?: { value: string }) => (s?.value ?? "").replace(/<[^>]+>/g, "").trim();
  return { title, url: ii.url, artist: strip(ii.extmetadata?.Artist) || "unknown", license: strip(ii.extmetadata?.LicenseShortName) || "see Commons" };
}

/** Download, trim silence, even out loudness, mono 48 kbps MP3. Undefined if it isn't usable audio. */
async function transcode(url: string, key: string): Promise<string | undefined> {
  const ext = new URL(url).pathname.split(".").pop()!.toLowerCase();
  const raw = `${RAW}/${key}.${ext}`;
  if (!(await exists(raw))) {
    // upload.wikimedia.org blocks bursts for 10 minutes even at one file per 4 s; go slow.
    if (url.includes("upload.wikimedia.org")) await sleep(20_000);
    const res = await get(url, 8);
    if (!res.ok || /text|html|json/.test(res.headers.get("content-type") ?? "")) { console.warn(`  skip ${key}: ${res.status} ${res.headers.get("content-type")}`); return; }
    await write(raw, res);
  }
  const file = `${key}.mp3`;
  const trim = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05";
  try {
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", raw, "-ac", "1", "-ar", "24000",
      "-af", `${trim},areverse,${trim},areverse,loudnorm=I=-18:TP=-1.5`, "-c:a", "libmp3lame", "-b:a", "48k", `${OUT}/${file}`], { stdio: "pipe" });
  } catch {
    console.warn(`  skip ${key}: ffmpeg couldn't read ${raw}`);
    return;
  }
  return file;
}

// ---------------------------------------------------------------- run
const manifest: Record<string, { name?: Pron & { text: string }; capital?: Pron & { text: string } }> = {};
const credits: string[] = [];
let n = 0;
for (const w of wanted) {
  const key = `${slug(w.id)}-${w.field}`;
  const prev = previous[w.id]?.[w.field];
  const pron: Pron = {};
  const title = w.qid ? enTitle.get(w.qid) : undefined;
  if (title) Object.assign(pron, await wikiPronunciation(title));

  const v = await voa(w.text);
  const voaFile = v && (await transcode(v.url, key));
  if (v && !pron.respell) pron.respell = v.respell;
  if (voaFile) {
    Object.assign(pron, { audio: voaFile, credit: "Voice of America Pronunciation Guide (public domain)" });
  } else {
    const c = await commons(w.text);
    const file = c && (await transcode(c.url, key));
    if (c && file) {
      Object.assign(pron, { audio: file, credit: `${c.artist}, ${c.license}, via Wikimedia Commons` });
      credits.push(`- ${w.text} (${file}): [${c.title.replace(/^File:/, "")}](https://commons.wikimedia.org/wiki/${encodeURIComponent(c.title.replace(/ /g, "_"))}) by ${c.artist}, ${c.license}`);
    }
  }
  if (!pron.audio && prev?.audio && (await exists(`${OUT}/${prev.audio}`))) Object.assign(pron, { audio: prev.audio, credit: prev.credit });
  if (Object.keys(pron).length) (manifest[w.id] ??= {})[w.field] = { ...pron, text: w.text };
  if (++n % 25 === 0) console.log(`  ${n}/${wanted.length}`);
  await sleep(600);
}

await write(MANIFEST, JSON.stringify(manifest, null, 1) + "\n");
await write(`${OUT}/CREDITS.md`, `# Pronunciation recordings\n\nVOA recordings are US government works (public domain). Wikimedia Commons recordings:\n\n${credits.sort().join("\n")}\n`);
const all = Object.values(manifest).flatMap((m) => [m.name, m.capital]).filter(Boolean) as Pron[];
console.log(`${wanted.length} names: ${all.filter((p) => p.audio).length} with audio, ${all.filter((p) => p.respell).length} with a respelling, ${all.filter((p) => p.ipa).length} with IPA`);
