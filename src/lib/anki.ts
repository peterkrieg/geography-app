/**
 * Import an Anki "Ultimate Geography" collection, entirely in the browser.
 *
 * Accepts an .apkg / .colpkg export (zip, with collection.anki21b zstd-compressed in recent
 * Anki versions) or a raw collection.anki2 SQLite file. Notes are matched to our entities
 * by Ultimate Geography GUID, then by name; each card's review history is replayed through
 * FSRS so the app starts with the same memory state Anki had.
 */
import type { Database, SqlJsStatic } from "sql.js";
import type { Country } from "../shared/data-types";
import type { CardType } from "../shared/cards";
import { normalize } from "./answer";

export interface AnkiReview { id: number; ease: number; type: number; time: number }
export interface AnkiCardParsed {
  entityId: string;
  type: CardType;
  template: string;
  suspended: boolean;
  reviews: AnkiReview[];
}
export interface AnkiParseResult {
  noteTypeName: string;
  notesMatched: number;
  notesUnmatched: string[];
  cards: AnkiCardParsed[];
  reviewCount: number;
  skippedTemplates: string[];
}

const SQLITE_MAGIC = "SQLite format 3";

async function openDb(file: File): Promise<Database> {
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
    import("sql.js"),
    import("sql.js/dist/sql-wasm.wasm?url"),
  ]);
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const buf = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(buf.slice(0, 15)) === SQLITE_MAGIC) return openCollection(SQL, buf);

  const { unzipSync } = await import("fflate");
  const files = unzipSync(buf);
  if (files["collection.anki21b"]) {
    const { decompress } = await import("fzstd");
    return openCollection(SQL, decompress(files["collection.anki21b"]));
  }
  const legacy = files["collection.anki21"] ?? files["collection.anki2"];
  if (!legacy) throw new Error("No Anki collection found in this file.");
  return openCollection(SQL, legacy);
}

/**
 * Anki declares columns with a custom "unicase" collation that only Anki registers, so
 * sql.js refuses to query those tables. Strip it from this in-memory copy's schema
 * (the user's file is never modified) and reopen.
 */
export function openCollection(SQL: SqlJsStatic, bytes: Uint8Array): Database {
  const db = new SQL.Database(bytes);
  const hasUnicase = db.exec("SELECT 1 FROM sqlite_master WHERE sql LIKE '%unicase%' LIMIT 1").length > 0;
  if (!hasUnicase) return db;
  db.run("PRAGMA writable_schema = ON");
  db.run("UPDATE sqlite_master SET sql = replace(sql, 'COLLATE unicase', '') WHERE sql LIKE '%unicase%'");
  db.run("PRAGMA writable_schema = OFF");
  const fixed = db.export();
  db.close();
  return new SQL.Database(fixed);
}

const rows = <T extends Record<string, unknown>>(db: Database, sql: string, params: (string | number)[] = []): T[] => {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const out: T[] = [];
  while (stmt.step()) out.push(stmt.getAsObject() as T);
  stmt.free();
  return out;
};

interface NoteType { id: number; name: string; fields: string[]; templates: Map<number, string> }

function noteTypes(db: Database): NoteType[] {
  const hasNew = rows(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='notetypes'").length > 0;
  if (hasNew) {
    // Anki indexes these tables with a custom "unicase" collation that sql.js lacks, which
    // breaks WHERE clauses on them; read whole tables and filter in JS instead.
    const fields = rows<{ ntid: number; ord: number; name: string }>(db, "SELECT ntid, ord, name FROM fields");
    const tmpls = rows<{ ntid: number; ord: number; name: string }>(db, "SELECT ntid, ord, name FROM templates");
    return rows<{ id: number; name: string }>(db, "SELECT id, name FROM notetypes").map((nt) => ({
      id: nt.id,
      name: nt.name,
      fields: fields.filter((f) => f.ntid === nt.id).sort((a, b) => a.ord - b.ord).map((f) => f.name),
      templates: new Map(tmpls.filter((t) => t.ntid === nt.id).map((t) => [t.ord, t.name])),
    }));
  }
  const col = rows<{ models: string }>(db, "SELECT models FROM col")[0];
  const models = JSON.parse(col?.models ?? "{}") as Record<string, { id: number; name: string; flds: { name: string }[]; tmpls: { ord: number; name: string }[] }>;
  return Object.values(models).map((m) => ({
    id: Number(m.id),
    name: m.name,
    fields: m.flds.map((f) => f.name),
    templates: new Map(m.tmpls.map((t) => [t.ord, t.name])),
  }));
}

/** Ultimate Geography templates → our card types. Map history seeds both map card types. */
function templateTypes(name: string): CardType[] {
  const n = name.toLowerCase();
  if (n.includes("flag")) return ["flag"];
  if (n.includes("map")) return ["identify", "locate"];
  if (n.startsWith("country") && n.includes("capital")) return ["capital"];
  return []; // "Capital - Country" has no direct equivalent
}

export async function parseAnki(file: File, countries: Country[], opts: { mapSeedsLocate: boolean }): Promise<AnkiParseResult> {
  const db = await openDb(file);
  try {
    return parseAnkiDb(db, countries, opts);
  } finally {
    db.close();
  }
}

export function parseAnkiDb(db: Database, countries: Country[], opts: { mapSeedsLocate: boolean }): AnkiParseResult {
  {
    const types = noteTypes(db);
    const ug =
      types.find((t) => /ultimate geography/i.test(t.name)) ??
      types.find((t) => ["Country", "Capital", "Flag", "Map"].every((f) => t.fields.includes(f)));
    if (!ug) throw new Error("No Ultimate Geography notes found. Is this the right deck?");

    const byGuid = new Map(countries.filter((c) => c.ug?.guid).map((c) => [c.ug!.guid!, c]));
    const byName = new Map<string, Country>();
    for (const c of countries) for (const n of [c.name, ...c.aliases, c.ug?.name ?? ""]) if (n) byName.set(normalize(n), c);
    // Names older deck versions used
    const LEGACY: Record<string, string> = { swaziland: "SWZ", macedonia: "MKD", "east timor": "TLS", burma: "MMR", "czech republic": "CZE", "cape verde": "CPV" };

    const notes = rows<{ id: number; guid: string; flds: string }>(db, "SELECT id, guid, flds FROM notes WHERE mid = ?", [ug.id]);
    const noteEntity = new Map<number, string>();
    const unmatched: string[] = [];
    for (const n of notes) {
      const name = n.flds.split("\x1f")[0]!.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim();
      const c = byGuid.get(n.guid) ?? byName.get(normalize(name));
      const id = c?.id ?? LEGACY[normalize(name)];
      if (id && countries.some((x) => x.id === id)) noteEntity.set(n.id, id);
      else unmatched.push(name);
    }

    const cards = rows<{ id: number; nid: number; ord: number; queue: number }>(
      db,
      `SELECT id, nid, ord, queue FROM cards WHERE nid IN (SELECT id FROM notes WHERE mid = ?)`,
      [ug.id],
    );
    const revlog = rows<{ id: number; cid: number; ease: number; type: number; time: number }>(
      db,
      `SELECT id, cid, ease, type, time FROM revlog WHERE cid IN (SELECT c.id FROM cards c JOIN notes n ON n.id = c.nid WHERE n.mid = ?) ORDER BY id`,
      [ug.id],
    );
    const byCard = new Map<number, AnkiReview[]>();
    for (const r of revlog) {
      const list = byCard.get(r.cid) ?? [];
      list.push({ id: r.id, ease: r.ease, type: r.type, time: r.time });
      byCard.set(r.cid, list);
    }

    const out: AnkiCardParsed[] = [];
    const skipped = new Set<string>();
    for (const card of cards) {
      const entityId = noteEntity.get(card.nid);
      if (!entityId) continue;
      const template = ug.templates.get(card.ord) ?? `#${card.ord}`;
      let ts = templateTypes(template);
      if (!opts.mapSeedsLocate) ts = ts.filter((t) => t !== "locate");
      if (!ts.length) { skipped.add(template); continue; }
      const reviews = (byCard.get(card.id) ?? []).filter((r) => r.ease >= 1 && r.ease <= 4);
      if (!reviews.length) continue; // never studied: stays new
      for (const type of ts) out.push({ entityId, type, template, suspended: card.queue === -1, reviews });
    }
    return {
      noteTypeName: ug.name,
      notesMatched: noteEntity.size,
      notesUnmatched: unmatched,
      cards: out,
      reviewCount: out.reduce((n, c) => n + c.reviews.length, 0),
      skippedTemplates: [...skipped],
    };
  }
}

/** Replay each card's history through FSRS. Returns the payload for POST /api/import/anki. */
export async function replayAnki(parsed: AnkiParseResult, retention: number, keepSuspensions: boolean) {
  const { DefaultScheduler } = await import("ts-fsrs");
  const scheduler = await DefaultScheduler({ desiredRetention: retention, enableFuzz: true, learningSteps: ["1m", "10m"], relearningSteps: ["10m"] });
  const cards: { e: string; t: CardType; f: unknown; s: boolean; u: number }[] = [];
  const logs: { id: string; e: string; t: CardType; r: number; p: number; at: number; ms: number | null }[] = [];
  for (const c of parsed.cards) {
    let card = scheduler.newCard({ now: new Date(c.reviews[0]!.id) });
    for (const r of c.reviews) {
      const at = new Date(r.id);
      const prev = card.state;
      card = scheduler.review({ card, grade: r.ease as 1 | 2 | 3 | 4, now: at }).card;
      logs.push({ id: `anki-${r.id}-${c.type}`, e: c.entityId, t: c.type, r: r.ease, p: prev, at: r.id, ms: r.time || null });
    }
    // A card suspended right after an "Easy" was suspended for being too easy: keep it retired either way.
    const tooEasy = c.suspended && c.reviews.at(-1)!.ease === 4;
    cards.push({ e: c.entityId, t: c.type, f: card, s: (keepSuspensions && c.suspended) || tooEasy, u: c.reviews.at(-1)!.id });
  }
  return { cards, logs };
}
