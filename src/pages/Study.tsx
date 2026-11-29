import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, tz, type QueueResponse, type Settings } from "../lib/api";
import { useCatalog, useWorld } from "../lib/data";
import { CARD_TYPE_INFO, parseKey, type CardType } from "../shared/cards";
import { StudyCard, pickFlagChoices } from "../cards/Cards";
import { preloadAudio, preloadImage } from "../lib/preload";
import { audioUrl, autoplayEnabled, say, stopSaying } from "../lib/audio";
import { Say } from "../components/Say";
import type { Pron } from "../shared/data-types";
import { flagUrl } from "../lib/data";
import type { Country } from "../shared/data-types";
import { GradeButtons } from "../components/GradeButtons";
import { HookPanel } from "../components/HookPanel";
import { CountryFacts } from "../components/CountryFacts";
import { RATING_LABEL, suggestRating, type Outcome, type Rating } from "../lib/grading";
import { enqueue, flush, pendingKeys, undoReview } from "../lib/outbox";

interface Item {
  key: string;
  entityId: string;
  type: CardType;
  isNew: boolean;
  fsrs: { stability: number; reps: number; lapses: number; state: number } | null;
  notBefore: number;
  /** Set on a learning-step repeat: the review that scheduled it. */
  fromReview?: string;
}

interface Done { kind: "review" | "retire"; id: string; item: Item; rating: Rating; correct: boolean; name: string }

/**
 * Which names a card says out loud, and when. Names already on screen play when the card appears;
 * names that are the answer play only once you've answered.
 */
function spoken(type: CardType, c: Country, fsrs: Item["fsrs"]): { prompt?: { name: string; pron?: Pron }; answer?: { name: string; pron?: Pron } } {
  const country = { name: c.name, pron: c.pron?.name };
  const capital = c.capital ? { name: c.capital.answers[0]!, pron: c.pron?.capital } : undefined;
  switch (type) {
    case "locate": return { prompt: country };
    case "identify": return { answer: country };
    case "capital": return { prompt: country, answer: capital };
    case "flag": return !fsrs || fsrs.stability < 7 ? { prompt: country } : { answer: country }; // same rule as FlagCard's mode
    case "languages": return { prompt: country };
  }
}

/** Due cards first, with a new card mixed in every few reviews. */
function buildSession(q: QueueResponse): Item[] {
  const due: Item[] = q.due.map((d) => ({ key: d.key, ...parseKey(d.key), entityId: parseKey(d.key).entityId, isNew: false, fsrs: d.fsrs, notBefore: 0 }));
  const fresh: Item[] = q.new.map((k) => ({ key: k, ...parseKey(k), entityId: parseKey(k).entityId, isNew: true, fsrs: null, notBefore: 0 }));
  const out: Item[] = [];
  let i = 0, j = 0;
  while (i < due.length || j < fresh.length) {
    for (let n = 0; n < 3 && i < due.length; n++) out.push(due[i++]!);
    if (j < fresh.length) out.push(fresh[j++]!);
  }
  return out;
}

export function Study() {
  const qc = useQueryClient();
  const { data: catalog } = useCatalog();
  const { data: world } = useWorld();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
  // Always build a session from a fresh queue (never a cached one), after sending any reviews
  // still in the outbox, and leave out cards whose review hasn't reached the server yet.
  const [sessionId] = useState(() => Date.now());
  const queue = useQuery({
    queryKey: ["study-queue", sessionId],
    queryFn: async () => {
      await flush();
      const q = await api<QueueResponse>(`/study/queue?tz=${tz()}`);
      const pending = pendingKeys();
      return { ...q, due: q.due.filter((d) => !pending.has(d.key)), new: q.new.filter((k) => !pending.has(k)) };
    },
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

  const [items, setItems] = useState<Item[] | null>(null);
  const [current, setCurrent] = useState<Item | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [stats, setStats] = useState({ done: 0, correct: 0, again: 0 });
  /** Countries shown most recently (newest last), so the same one doesn't come up again right away. */
  const recent = useRef<string[]>([]);
  const markShown = (entityId: string) => { recent.current = [...recent.current.filter((e) => e !== entityId), entityId].slice(-4); };
  const [history, setHistory] = useState<Done[]>([]);
  const undone = useRef(new Set<string>());
  const [undoMsg, setUndoMsg] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    if (!undoMsg) return;
    const t = setTimeout(() => setUndoMsg(null), 3000);
    return () => clearTimeout(t);
  }, [undoMsg]);
  const cardStart = useRef(performance.now());
  useEffect(() => { cardStart.current = performance.now(); }, [current]);

  const skip = useCallback((kind: "unknown" | "reveal") => {
    if (!current || outcome) return;
    setOutcome({ correct: false, skipped: kind, durationMs: Math.round(performance.now() - cardStart.current) });
  }, [current, outcome]);

  // Esc = "I don't know" (works while typing in an answer box too).
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); skip("unknown"); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [skip]);
  const [, tick] = useState(0);

  useEffect(() => {
    if (queue.data && catalog && items === null) setItems(buildSession(queue.data).filter((x) => catalog.byId.has(x.entityId)));
  }, [queue.data, catalog, items]);

  const pickNext = useCallback((list: Item[]) => {
    const now = Date.now();
    const ready = list.filter((x) => x.notBefore <= now);
    // Avoid any of the last few countries when there's a choice, and never the same one twice in a row.
    const last = recent.current.at(-1);
    const pick =
      ready.find((x) => !recent.current.includes(x.entityId)) ??
      ready.find((x) => x.entityId !== last) ??
      ready[0] ?? [...list].sort((a, b) => a.notBefore - b.notBefore)[0] ?? null;
    setCurrent(pick);
    setOutcome(null);
  }, []);

  useEffect(() => {
    if (items && !current && items.length) pickNext(items);
  }, [items, current, pickNext]);

  // Get the next few cards ready: pick flag options now and preload every flag they'll show.
  const flagChoices = useRef(new Map<string, Country[]>());
  useEffect(() => {
    if (!catalog || !items) return;
    const upcoming = [...(current ? [current] : []), ...items.filter((x) => x !== current).slice(0, 10)];
    for (const it of upcoming) {
      const c = catalog.byId.get(it.entityId);
      if (!c) continue;
      preloadImage(flagUrl(c));
      preloadAudio(audioUrl(c.pron?.name));
      if (it.type === "capital") preloadAudio(audioUrl(c.pron?.capital));
      if (it.type === "flag" && !flagChoices.current.has(it.key)) flagChoices.current.set(it.key, pickFlagChoices(c, catalog.countries));
      for (const x of flagChoices.current.get(it.key) ?? []) preloadImage(flagUrl(x));
    }
  }, [catalog, items, current]);

  // Say the names: on-screen ones as the card appears, the answer once it's revealed.
  const voice = current && catalog?.byId.get(current.entityId) ? spoken(current.type, catalog.byId.get(current.entityId)!, current.fsrs) : null;
  useEffect(() => {
    stopSaying();
    if (!voice?.prompt?.pron || !autoplayEnabled()) return;
    const t = setTimeout(() => say(voice.prompt!.pron), 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.key, current?.notBefore]);
  useEffect(() => {
    if (outcome && voice?.answer?.pron && autoplayEnabled()) say(voice.answer.pron);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!outcome]);
  useEffect(() => stopSaying, []);

  const pool = useMemo(
    () => (catalog && settings.data ? catalog.countries.filter((c) => settings.data!.packs.includes(c.pack)) : []),
    [catalog, settings.data],
  );

  const grade = useCallback(
    (rating: Rating) => {
      if (!current || !outcome || !items) return;
      const review = {
        id: crypto.randomUUID(),
        key: current.key,
        rating,
        reviewedAt: Date.now(),
        durationMs: outcome.durationMs,
        answer: outcome.answer,
        correct: outcome.correct,
      };
      enqueue(review);
      flagChoices.current.delete(current.key); // if it comes back later this session, shuffle afresh
      setHistory((h) => [...h.slice(-49), { kind: "review", id: review.id, item: current, rating, correct: !!outcome.correct, name: catalog?.byId.get(current.entityId)?.name ?? current.entityId }]);
      setUndoMsg(null);
      setStats((s) => ({ done: s.done + 1, correct: s.correct + (outcome.correct ? 1 : 0), again: s.again + (rating === 1 ? 1 : 0) }));
      markShown(current.entityId);
      const remaining = items.filter((x) => x !== current);
      setItems(remaining);
      pickNext(remaining);
      // Cards still in learning come back later in this session.
      void flush().then((results) => {
        const r = results.find((x) => x.key === review.key);
        if (!r || undone.current.has(review.id)) return;
        const dueAt = new Date(r.dueAt).getTime();
        if (dueAt - Date.now() < 20 * 60_000) {
          setItems((list) => {
            const next = [...(list ?? []).filter((x) => x.key !== current.key), { ...current, isNew: false, notBefore: dueAt, fromReview: review.id, fsrs: current.fsrs ? { ...current.fsrs, state: r.state } : { stability: 0, reps: 1, lapses: 0, state: r.state } }];
            return next;
          });
        }
        qc.invalidateQueries({ queryKey: ["cards"] });
      });
    },
    [current, outcome, items, pickNext, qc, catalog],
  );

  /** "I know this": retire the card so it never comes up again (undoable, and restorable in Settings). */
  const retire = useCallback(() => {
    if (!current || !items) return;
    const name = catalog?.byId.get(current.entityId)?.name ?? current.entityId;
    setHistory((h) => [...h.slice(-49), { kind: "retire", id: crypto.randomUUID(), item: current, rating: 4, correct: true, name }]);
    setUndoMsg(`Retired ${name} · ${CARD_TYPE_INFO[current.type].label}. Bring it back any time in Settings.`);
    markShown(current.entityId);
    const remaining = items.filter((x) => x.key !== current.key);
    setItems(remaining);
    pickNext(remaining);
    void api("/cards/suspend", { method: "POST", json: { key: current.key, suspended: true } })
      .catch((e) => setUndoMsg(`Couldn't retire ${name}: ${e instanceof Error ? e.message : e}`))
      .finally(() => qc.invalidateQueries({ queryKey: ["cards"] }));
  }, [current, items, catalog, pickNext, qc]);

  /** Take back the last grade and show that card again. */
  const undo = useCallback(async () => {
    const last = history.at(-1);
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    undone.current.add(last.id);
    if (last.kind === "review") setStats((s) => ({ done: s.done - 1, correct: s.correct - (last.correct ? 1 : 0), again: s.again - (last.rating === 1 ? 1 : 0) }));
    setItems((list) => [last.item, ...(list ?? []).filter((x) => x.fromReview !== last.id)]);
    setCurrent(last.item);
    setOutcome(null);
    try {
      if (last.kind === "retire") {
        await api("/cards/suspend", { method: "POST", json: { key: last.item.key, suspended: false } });
        setUndoMsg(`${last.name} · ${CARD_TYPE_INFO[last.item.type].label} is back`);
      } else {
        await undoReview(last.id);
        setUndoMsg(`Undid ${last.name} · ${CARD_TYPE_INFO[last.item.type].label} (${RATING_LABEL[last.rating]})`);
      }
    } catch (e) {
      setUndoMsg(`Couldn't undo on the server: ${e instanceof Error ? e.message : e}`);
    }
    qc.invalidateQueries({ queryKey: ["cards"] });
    qc.invalidateQueries({ queryKey: ["history"] });
  }, [history, qc]);

  // Cmd/Ctrl+Z = undo last review (but leave native undo alone while editing text).
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLInputElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA") && t.value) return;
      e.preventDefault();
      void undo();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [undo]);

  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
  /** Brief confirmation after undo/retire, out of the way of the card. */
  const toast = undoMsg ? (
    <div role="status" className="fixed bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-white shadow-lg dark:bg-slate-700">
      {undoMsg}
    </div>
  ) : null;
  const shortcuts = (revealed: boolean) => {
    const parts = [revealed && "↵ accept suggested grade · 1–4 pick a grade", history.length > 0 && `${mod}Z undo last review`].filter(Boolean);
    return parts.length ? <p className="mt-6 hidden text-center text-[11px] text-slate-400 sm:block dark:text-slate-500">{parts.join(" · ")}</p> : null;
  };

  // If everything left is waiting on a learning step, re-render when the first one is ready.
  useEffect(() => {
    if (!items?.length || current) return;
    const wait = Math.max(0, Math.min(...items.map((x) => x.notBefore)) - Date.now());
    const t = setTimeout(() => { tick((n) => n + 1); pickNext(items); }, Math.min(wait, 60_000));
    return () => clearTimeout(t);
  }, [items, current, pickNext]);

  if (!catalog || !world || !settings.data || !queue.data || items === null) return <Centered>Loading…</Centered>;

  if (!current) {
    const waiting = items.length;
    return (
      <Centered>
        <div className="card max-w-md p-8 text-center">
          <div className="mb-2 text-4xl">🌍</div>
          <h1 className="text-xl font-bold">{stats.done ? "Session complete" : "Nothing due right now"}</h1>
          {stats.done > 0 && (
            <p className="mt-2 text-slate-600 dark:text-slate-400">
              {stats.done} reviews · {Math.round((stats.correct / stats.done) * 100)}% correct
            </p>
          )}
          {waiting > 0 && <p className="mt-2 text-sm text-slate-500">{waiting} card{waiting > 1 ? "s" : ""} in learning will be back in a few minutes.</p>}
          {queue.data.newRemaining === 0 && queue.data.newTotal > 0 && <p className="mt-2 text-sm text-slate-500">You've hit today's new-card limit. Change it in Settings.</p>}
          <div className="mt-6 flex justify-center gap-2">
            <Link to="/" className="btn btn-primary">Dashboard</Link>
            <Link to="/explore" className="btn btn-outline">Explore the map</Link>
          </div>
          {toast}
        </div>
      </Centered>
    );
  }

  const country = catalog.byId.get(current.entityId)!;
  const suggested = outcome ? suggestRating(outcome) : 3;
  const counts = {
    new: items.filter((x) => x.isNew).length,
    learning: items.filter((x) => !x.isNew && x.fsrs && (x.fsrs.state === 1 || x.fsrs.state === 3)).length,
    review: items.filter((x) => !x.isNew && x.fsrs && x.fsrs.state === 2).length,
  };
  const struggling = (current.fsrs?.lapses ?? 0) >= 3 && outcome && !outcome.correct && outcome.skipped !== "reveal";

  return (
    <div className="mx-auto max-w-3xl px-3 pt-3 pb-24 sm:px-4 lg:max-w-5xl">
      <div className="mb-3 flex items-center justify-between text-sm">
        <Link to="/" className="btn btn-ghost px-2 py-1">✕ End</Link>
        <div className="flex items-center gap-3 tabular-nums">
          <span className="text-sky-600" title="New">{counts.new} new</span>
          <span className="text-red-600" title="Learning">{counts.learning} learning</span>
          <span className="text-green-600" title="Review">{counts.review} review</span>
        </div>
        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold dark:bg-slate-800">
          {CARD_TYPE_INFO[current.type].label}{current.isNew ? " · new" : ""}
        </span>
      </div>

      <div className="card p-4 sm:p-6">
        <StudyCard
          key={current.key + current.notBefore}
          type={current.type}
          country={country}
          catalog={catalog}
          world={world}
          pool={pool}
          fsrs={current.fsrs}
          revealed={!!outcome}
          onAnswer={setOutcome}
          flagChoices={flagChoices.current.get(current.key)}
        />
        {voice && (voice.prompt?.pron || (outcome && voice.answer?.pron)) && (
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 border-t border-slate-100 pt-3 text-sm dark:border-slate-800">
            {[voice.prompt, outcome ? voice.answer : undefined].map((v) => v?.pron && (
              <span key={v.name} className="inline-flex items-center gap-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">{v.name}</span>
                <Say pron={v.pron} name={v.name} />
              </span>
            ))}
          </div>
        )}
      </div>

      {!outcome && (
        <div className="mt-3 flex justify-center gap-2">
          <button className="btn btn-ghost text-slate-500 dark:text-slate-400" onClick={() => skip("unknown")}>
            I don't know <span className="kbd">Esc</span>
          </button>
          <button className="btn btn-ghost text-slate-500 dark:text-slate-400" onClick={() => skip("reveal")} title="Reveal the answer and grade yourself, like Anki">
            Show answer
          </button>
          <button className="btn btn-ghost text-slate-500 dark:text-slate-400" onClick={retire} title="Too easy: never show this card again (undo with ⌘Z, or bring it back in Settings)">
            I know this ✓
          </button>
        </div>
      )}

      {outcome && (
        <div className="mt-4 space-y-4">
          <div className={`text-center text-lg font-bold ${outcome.skipped ? "text-slate-600 dark:text-slate-300" : outcome.correct ? "text-green-600" : outcome.partial ? "text-amber-600" : "text-red-600"}`}>
            {outcome.skipped === "unknown" ? "Here's the answer. It'll come back soon."
              : outcome.skipped === "reveal" ? "How well did you know it?"
              : outcome.correct ? (outcome.nearMiss ? "Correct (typo accepted)" : "Correct") : outcome.partial ? "Partly right" : "Not quite"}
          </div>
          <GradeButtons suggested={suggested} onGrade={grade} />
          <div className="-mt-2 text-center">
            <button className="btn btn-ghost px-2 py-1 text-xs font-normal text-slate-500 dark:text-slate-400" onClick={retire} title="Never show this card again (undo with ⌘Z, or bring it back in Settings)">
              Too easy? Retire this card
            </button>
          </div>
          <div className="card space-y-4 p-4 sm:p-6">
            <HookPanel country={country} fact={CARD_TYPE_INFO[current.type].fact} prompt={!!struggling} />
            <details className="group" open={moreOpen} onToggle={(e) => setMoreOpen((e.target as HTMLDetailsElement).open)}>
              <summary className="cursor-pointer text-sm font-medium text-slate-600 dark:text-slate-400">More about {country.name}</summary>
              {/* Rendered only when open, so the map sizes itself to a visible box. */}
              {moreOpen && <div className="pt-3"><CountryFacts country={country} catalog={catalog} compact showMap /></div>}
            </details>
          </div>
        </div>
      )}

      {shortcuts(!!outcome)}
      {toast}
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-[60vh] items-center justify-center p-4 text-slate-500">{children}</div>;
}
