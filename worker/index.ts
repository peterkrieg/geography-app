import { Hono } from "hono";
import { createAuth } from "./auth";
import { getScheduler, reviveCard, type FsrsCard } from "./lib/scheduler";
import { CARD_TYPES, DEFAULT_SETTINGS, hasCard, newCardOrder, parseKey, type CardType } from "../src/shared/cards";
import type { CountriesFile, Country } from "../src/shared/data-types";
import data from "../public/data/countries.json";

const countries = (data as unknown as CountriesFile).countries;
const byId = new Map<string, Country>(countries.map((c) => [c.id, c]));
const PACKS = ["core", "territories"];

type Vars = { userId: string };
const app = new Hono<{ Bindings: Env; Variables: Vars }>().basePath("/api");

app.on(["GET", "POST"], "/auth/*", (c) => createAuth(c.env).handler(c.req.raw));
app.get("/health", (c) => c.json({ ok: true }));
app.get("/config", (c) => c.json({ google: !!(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET) }));

// Everything below requires a signed-in user.
app.use("*", async (c, next) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "unauthorized" }, 401);
  c.set("userId", session.user.id);
  await next();
});

// ------------------------------------------------------------------ settings
interface Settings { packs: string[]; cardTypes: CardType[]; newPerDay: number; retention: number }

async function getSettings(db: D1Database, userId: string): Promise<Settings> {
  const row = await db
    .prepare("SELECT packs, card_types, new_per_day, retention FROM user_settings WHERE user_id = ?")
    .bind(userId)
    .first<{ packs: string; card_types: string; new_per_day: number; retention: number }>();
  if (!row) return { ...DEFAULT_SETTINGS };
  return { packs: JSON.parse(row.packs), cardTypes: JSON.parse(row.card_types), newPerDay: row.new_per_day, retention: row.retention };
}

app.get("/settings", async (c) => c.json(await getSettings(c.env.DB, c.get("userId"))));

app.put("/settings", async (c) => {
  const body = await c.req.json<Partial<Settings>>();
  const cur = await getSettings(c.env.DB, c.get("userId"));
  const next: Settings = {
    packs: (body.packs ?? cur.packs).filter((p) => PACKS.includes(p)),
    cardTypes: (body.cardTypes ?? cur.cardTypes).filter((t) => (CARD_TYPES as readonly string[]).includes(t)),
    newPerDay: clamp(Math.round(body.newPerDay ?? cur.newPerDay), 0, 200),
    retention: clamp(body.retention ?? cur.retention, 0.7, 0.97),
  };
  await c.env.DB.prepare(
    `INSERT INTO user_settings (user_id, packs, card_types, new_per_day, retention, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET packs = excluded.packs, card_types = excluded.card_types,
       new_per_day = excluded.new_per_day, retention = excluded.retention, updated_at = excluded.updated_at`,
  )
    .bind(c.get("userId"), JSON.stringify(next.packs), JSON.stringify(next.cardTypes), next.newPerDay, next.retention, Date.now())
    .run();
  return c.json(next);
});

// ------------------------------------------------------------------ study queue
/** Study days roll over at 4am local time, like Anki. tz = Date#getTimezoneOffset() in minutes. */
function dayStart(now: number, tzOffsetMin: number) {
  const local = now - tzOffsetMin * 60_000 - 4 * 3_600_000;
  return Math.floor(local / 86_400_000) * 86_400_000 + tzOffsetMin * 60_000 + 4 * 3_600_000;
}
const enabled = (s: Settings, entityId: string, type: CardType) => {
  const c = byId.get(entityId);
  return !!c && s.packs.includes(c.pack) && s.cardTypes.includes(type) && hasCard(c, type);
};

app.get("/study/queue", async (c) => {
  const userId = c.get("userId");
  const tz = Number(c.req.query("tz") ?? 0);
  const now = Date.now();
  const s = await getSettings(c.env.DB, userId);
  const db = c.env.DB;

  const [dueRows, seenRows, introduced] = await db.batch([
    db.prepare(
      "SELECT entity_id, card_type, fsrs FROM card_state WHERE user_id = ? AND suspended = 0 AND due <= ? ORDER BY due LIMIT 1000",
    ).bind(userId, now + 20 * 60_000),
    db.prepare("SELECT entity_id, card_type FROM card_state WHERE user_id = ?").bind(userId),
    db.prepare("SELECT COUNT(*) AS n FROM review_log WHERE user_id = ? AND reviewed_at >= ? AND prev_state = 0 AND source = 'app'").bind(
      userId, dayStart(now, tz),
    ),
  ]);
  const due = (dueRows!.results as { entity_id: string; card_type: CardType; fsrs: string }[])
    .filter((r) => enabled(s, r.entity_id, r.card_type))
    .map((r) => ({ key: `${r.entity_id}:${r.card_type}`, fsrs: JSON.parse(r.fsrs) }));
  const seen = new Set((seenRows!.results as { entity_id: string; card_type: string }[]).map((r) => `${r.entity_id}:${r.card_type}`));
  const introducedToday = (introduced!.results[0] as { n: number }).n;
  const newRemaining = Math.max(0, s.newPerDay - introducedToday);
  const allNew = newCardOrder(countries, s.packs, s.cardTypes).filter((k) => !seen.has(k));
  return c.json({ due, new: allNew.slice(0, newRemaining), newRemaining, newTotal: allNew.length, introducedToday });
});

// ------------------------------------------------------------------ reviews
interface ReviewIn { id: string; key: string; rating: 1 | 2 | 3 | 4; reviewedAt: number; durationMs?: number; answer?: string; correct?: boolean }

app.post("/reviews", async (c) => {
  const userId = c.get("userId");
  const { reviews } = await c.req.json<{ reviews: ReviewIn[] }>();
  if (!Array.isArray(reviews) || reviews.length > 50) return c.json({ error: "bad request" }, 400);
  const now = Date.now();
  const db = c.env.DB;
  const s = await getSettings(db, userId);
  const scheduler = await getScheduler(s.retention);

  const valid = reviews
    .filter((r) => {
      const { entityId, type } = parseKey(r.key);
      return (
        typeof r.id === "string" && r.id.length <= 64 && byId.has(entityId) && (CARD_TYPES as readonly string[]).includes(type) &&
        [1, 2, 3, 4].includes(r.rating) && r.reviewedAt > now - 30 * 86_400_000 && r.reviewedAt <= now + 60_000
      );
    })
    .sort((a, b) => a.reviewedAt - b.reviewedAt);
  if (!valid.length) return c.json({ cards: [] });

  // Skip reviews already applied (client retries after a dropped response).
  const placeholders = valid.map(() => "?").join(",");
  const existing = await db
    .prepare(`SELECT id FROM review_log WHERE user_id = ? AND id IN (${placeholders})`)
    .bind(userId, ...valid.map((r) => r.id))
    .all<{ id: string }>();
  const done = new Set(existing.results.map((r) => r.id));
  const todo = valid.filter((r) => !done.has(r.id));

  const out: { key: string; dueAt: string; state: number }[] = [];
  const stmts: D1PreparedStatement[] = [];
  const cache = new Map<string, FsrsCard | null>();
  for (const r of todo) {
    const { entityId, type } = parseKey(r.key);
    if (!cache.has(r.key)) {
      const row = await db
        .prepare("SELECT fsrs FROM card_state WHERE user_id = ? AND entity_id = ? AND card_type = ?")
        .bind(userId, entityId, type)
        .first<{ fsrs: string }>();
      cache.set(r.key, row ? reviveCard(row.fsrs) : null);
    }
    const before = cache.get(r.key) ?? null;
    const prev = before ?? (scheduler.newCard({ now: new Date(r.reviewedAt) }) as FsrsCard);
    const res = scheduler.review({ card: prev as never, grade: r.rating, now: new Date(r.reviewedAt) }); // ts-fsrs v6 card types are stricter than its runtime
    const card = res.card as FsrsCard;
    cache.set(r.key, card);
    stmts.push(
      db.prepare(
        `INSERT INTO card_state (user_id, entity_id, card_type, due, state, reps, lapses, stability, fsrs, suspended, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT(user_id, entity_id, card_type) DO UPDATE SET due = excluded.due, state = excluded.state, reps = excluded.reps,
           lapses = excluded.lapses, stability = excluded.stability, fsrs = excluded.fsrs, updated_at = excluded.updated_at`,
      ).bind(userId, entityId, type, card.dueAt.getTime(), card.state, card.reps, card.lapses, card.stability, JSON.stringify(card), r.reviewedAt),
      db.prepare(
        `INSERT OR IGNORE INTO review_log (id, user_id, entity_id, card_type, rating, prev_state, reviewed_at, duration_ms, answer, correct, source, prev_fsrs)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'app', ?)`,
      ).bind(
        r.id, userId, entityId, type, r.rating, prev.state, r.reviewedAt, r.durationMs ?? null, r.answer?.slice(0, 200) ?? null,
        r.correct == null ? null : r.correct ? 1 : 0, before ? JSON.stringify(before) : "new",
      ),
    );
    out.push({ key: r.key, dueAt: card.dueAt.toISOString(), state: card.state });
  }
  if (stmts.length) await db.batch(stmts);
  return c.json({ cards: out });
});

/**
 * Undo one review: put the card back exactly as it was and drop the log row. Only the card's
 * most recent review can be undone, so repeated undos walk back in order.
 */
app.post("/reviews/undo", async (c) => {
  const userId = c.get("userId");
  const { id } = await c.req.json<{ id: string }>();
  const db = c.env.DB;
  const row = await db
    .prepare("SELECT entity_id, card_type, reviewed_at, prev_fsrs FROM review_log WHERE user_id = ? AND id = ?")
    .bind(userId, id)
    .first<{ entity_id: string; card_type: string; reviewed_at: number; prev_fsrs: string | null }>();
  if (!row) return c.json({ ok: true, missing: true });
  if (!row.prev_fsrs) return c.json({ error: "This review can't be undone." }, 409);
  const later = await db
    .prepare("SELECT 1 FROM review_log WHERE user_id = ? AND entity_id = ? AND card_type = ? AND reviewed_at > ? LIMIT 1")
    .bind(userId, row.entity_id, row.card_type, row.reviewed_at)
    .first();
  if (later) return c.json({ error: "Undo the later review of this card first." }, 409);

  const stmts: D1PreparedStatement[] = [db.prepare("DELETE FROM review_log WHERE user_id = ? AND id = ?").bind(userId, id)];
  if (row.prev_fsrs === "new") {
    stmts.push(db.prepare("DELETE FROM card_state WHERE user_id = ? AND entity_id = ? AND card_type = ?").bind(userId, row.entity_id, row.card_type));
  } else {
    const card = reviveCard(row.prev_fsrs);
    stmts.push(
      db.prepare(
        `UPDATE card_state SET due = ?, state = ?, reps = ?, lapses = ?, stability = ?, fsrs = ?, updated_at = ?
         WHERE user_id = ? AND entity_id = ? AND card_type = ?`,
      ).bind(card.dueAt.getTime(), card.state, card.reps, card.lapses, card.stability, row.prev_fsrs, card.lastReviewAt?.getTime() ?? Date.now(), userId, row.entity_id, row.card_type),
    );
  }
  await db.batch(stmts);
  return c.json({ ok: true });
});

/** Retire a card you obviously know (it never comes up again), or bring it back. */
app.post("/cards/suspend", async (c) => {
  const userId = c.get("userId");
  const { key, suspended } = await c.req.json<{ key: string; suspended: boolean }>();
  const { entityId, type } = parseKey(key);
  if (!byId.has(entityId) || !(CARD_TYPES as readonly string[]).includes(type)) return c.json({ error: "bad request" }, 400);
  const db = c.env.DB;
  const now = Date.now();
  if (suspended) {
    // A never-seen card gets a placeholder row so it also stops appearing as new.
    const card = (await getScheduler(0.9)).newCard({ now: new Date(now) }) as FsrsCard;
    await db.prepare(
      `INSERT INTO card_state (user_id, entity_id, card_type, due, state, reps, lapses, stability, fsrs, suspended, updated_at)
       VALUES (?, ?, ?, ?, 0, 0, 0, 0, ?, 1, ?)
       ON CONFLICT(user_id, entity_id, card_type) DO UPDATE SET suspended = 1`,
    ).bind(userId, entityId, type, now, JSON.stringify(card), now).run();
  } else {
    await db.batch([
      db.prepare("DELETE FROM card_state WHERE user_id = ? AND entity_id = ? AND card_type = ? AND reps = 0").bind(userId, entityId, type),
      db.prepare("UPDATE card_state SET suspended = 0 WHERE user_id = ? AND entity_id = ? AND card_type = ?").bind(userId, entityId, type),
    ]);
  }
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ progress + stats
app.get("/cards", async (c) => {
  const rows = await c.env.DB.prepare(
    "SELECT entity_id, card_type, due, state, reps, lapses, stability, suspended FROM card_state WHERE user_id = ?",
  )
    .bind(c.get("userId"))
    .all();
  return c.json({ cards: rows.results });
});

/**
 * Reviews per local calendar day for one year (GitHub-style activity graph), plus every
 * year that has any reviews. tz = Date#getTimezoneOffset() in minutes.
 */
app.get("/stats/history", async (c) => {
  const tz = Math.round(Number(c.req.query("tz") ?? 0));
  const year = Math.round(Number(c.req.query("year") ?? new Date().getUTCFullYear()));
  const userId = c.get("userId");
  // Local-time window for the year, as UTC ms.
  const from = Date.UTC(year, 0, 1) + tz * 60_000;
  const to = Date.UTC(year + 1, 0, 1) + tz * 60_000;
  const localDay = `date((reviewed_at - ? * 60000) / 1000, 'unixepoch')`;
  const [days, first, last] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT ${localDay} AS date, COUNT(*) AS n FROM review_log
       WHERE user_id = ? AND reviewed_at >= ? AND reviewed_at < ? GROUP BY date ORDER BY date`,
    ).bind(tz, userId, from, to),
    // First and last review straight off the (user_id, reviewed_at) index: one row each, not every review.
    c.env.DB.prepare("SELECT reviewed_at AS t FROM review_log WHERE user_id = ? ORDER BY reviewed_at ASC LIMIT 1").bind(userId),
    c.env.DB.prepare("SELECT reviewed_at AS t FROM review_log WHERE user_id = ? ORDER BY reviewed_at DESC LIMIT 1").bind(userId),
  ]);
  const lo = (first!.results[0] as { t: number } | undefined)?.t;
  const hi = (last!.results[0] as { t: number } | undefined)?.t;
  const yearOf = (ms: number) => new Date(ms - tz * 60_000).getUTCFullYear();
  const span = lo == null || hi == null ? [] : Array.from({ length: yearOf(hi) - yearOf(lo) + 1 }, (_, i) => yearOf(hi) - i);
  return c.json({ year, days: days!.results, years: span });
});

// ------------------------------------------------------------------ personal memory hooks
app.get("/hooks", async (c) => {
  const rows = await c.env.DB.prepare("SELECT entity_id, fact, text FROM user_hook WHERE user_id = ?").bind(c.get("userId")).all();
  return c.json({ hooks: rows.results });
});

app.put("/hooks", async (c) => {
  const { entityId, fact, text } = await c.req.json<{ entityId: string; fact: string; text: string }>();
  if (!byId.has(entityId) || !["location", "capital", "flag", "languages"].includes(fact)) return c.json({ error: "bad request" }, 400);
  const t = (text ?? "").trim().slice(0, 500);
  if (!t) {
    await c.env.DB.prepare("DELETE FROM user_hook WHERE user_id = ? AND entity_id = ? AND fact = ?").bind(c.get("userId"), entityId, fact).run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO user_hook (user_id, entity_id, fact, text, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, entity_id, fact) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`,
    )
      .bind(c.get("userId"), entityId, fact, t, Date.now())
      .run();
  }
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ Anki import
// The browser parses the .apkg and replays the review history through FSRS (too much CPU
// for a free-plan Worker), then sends final card states plus the raw history here.
interface ImportCard { e: string; t: CardType; f: Record<string, unknown>; s: boolean; u: number }
interface ImportLog { id: string; e: string; t: CardType; r: number; p: number; at: number; ms: number | null }

app.post("/import/anki", async (c) => {
  const userId = c.get("userId");
  const { cards, logs } = await c.req.json<{ cards: ImportCard[]; logs: ImportLog[] }>();
  if (!Array.isArray(cards) || !Array.isArray(logs) || cards.length > 5000 || logs.length > 100_000) return c.json({ error: "bad request" }, 400);
  const okCards = cards.filter((x) => byId.has(x.e) && (CARD_TYPES as readonly string[]).includes(x.t) && x.f && typeof x.u === "number");
  const okLogs = logs.filter((x) => byId.has(x.e) && x.r >= 1 && x.r <= 4 && typeof x.at === "number" && typeof x.id === "string");
  const db = c.env.DB;
  const rows = okCards.map((x) => ({
    e: x.e, t: x.t, s: x.s ? 1 : 0, u: x.u,
    due: new Date(x.f.dueAt as string).getTime(), st: x.f.state, reps: x.f.reps, lapses: x.f.lapses, stab: x.f.stability,
    f: JSON.stringify(x.f),
  }));
  // json_each lets one bound parameter carry thousands of rows (D1 caps bound params at 100 per query).
  const stmts: D1PreparedStatement[] = [];
  for (const chunk of chunks(rows, 800)) {
    stmts.push(
      db.prepare(
        `INSERT INTO card_state (user_id, entity_id, card_type, due, state, reps, lapses, stability, fsrs, suspended, updated_at)
         SELECT ?1, j.value->>'e', j.value->>'t', j.value->>'due', j.value->>'st', j.value->>'reps', j.value->>'lapses',
                j.value->>'stab', j.value->>'f', j.value->>'s', j.value->>'u'
         FROM json_each(?2) AS j WHERE true
         ON CONFLICT(user_id, entity_id, card_type) DO UPDATE SET due = excluded.due, state = excluded.state, reps = excluded.reps,
           lapses = excluded.lapses, stability = excluded.stability, fsrs = excluded.fsrs, suspended = excluded.suspended,
           updated_at = excluded.updated_at
         WHERE excluded.updated_at > card_state.updated_at`,
      ).bind(userId, JSON.stringify(chunk)),
    );
  }
  for (const chunk of chunks(okLogs, 2500)) {
    stmts.push(
      db.prepare(
        `INSERT OR IGNORE INTO review_log (id, user_id, entity_id, card_type, rating, prev_state, reviewed_at, duration_ms, source)
         SELECT j.value->>'id', ?1, j.value->>'e', j.value->>'t', j.value->>'r', j.value->>'p', j.value->>'at', j.value->>'ms', 'anki'
         FROM json_each(?2) AS j`,
      ).bind(userId, JSON.stringify(chunk)),
    );
  }
  await db.batch(stmts);
  return c.json({ cards: okCards.length, logs: okLogs.length });
});

app.delete("/progress", async (c) => {
  const userId = c.get("userId");
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM card_state WHERE user_id = ?").bind(userId),
    c.env.DB.prepare("DELETE FROM review_log WHERE user_id = ?").bind(userId),
  ]);
  return c.json({ ok: true });
});

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));
}
function chunks<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export default app;
