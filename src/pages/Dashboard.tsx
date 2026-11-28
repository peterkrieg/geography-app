import { useMemo } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, tz, type CardRow, type QueueResponse, type Settings } from "../lib/api";
import { useCatalog } from "../lib/data";
import { CARD_TYPE_INFO, hasCard, type CardType } from "../shared/cards";
import { Flag } from "../components/Flag";

export function Dashboard({ name }: { name?: string }) {
  const { data: catalog } = useCatalog();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
  const queue = useQuery({ queryKey: ["queue"], queryFn: () => api<QueueResponse>(`/study/queue?tz=${tz()}`), staleTime: 0 });
  const cards = useQuery({ queryKey: ["cards"], queryFn: () => api<{ cards: CardRow[] }>("/cards") });
  const history = useQuery({ queryKey: ["history"], queryFn: () => api<{ days: { day: number; n: number; again: number }[] }>(`/stats/history?tz=${tz()}`) });

  const progress = useMemo(() => {
    if (!catalog || !settings.data || !cards.data) return [];
    const pool = catalog.countries.filter((c) => settings.data!.packs.includes(c.pack));
    return settings.data.cardTypes.map((t) => {
      const total = pool.filter((c) => hasCard(c, t)).length;
      const mine = cards.data!.cards.filter((r) => r.card_type === t && pool.some((c) => c.id === r.entity_id));
      return { type: t, total, seen: mine.length, mature: mine.filter((r) => r.stability >= 21).length };
    });
  }, [catalog, settings.data, cards.data]);

  const weakest = useMemo(
    () => (cards.data?.cards ?? []).filter((c) => c.lapses >= 3).sort((a, b) => b.lapses - a.lapses || a.stability - b.stability).slice(0, 10),
    [cards.data],
  );

  const dueNow = queue.data?.due.filter((d) => new Date(d.fsrs.dueAt).getTime() <= Date.now()).length ?? 0;
  const newToday = queue.data?.new.length ?? 0;
  const noProgress = cards.data && cards.data.cards.length === 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6">
      <div className="card flex flex-col items-start justify-between gap-4 p-6 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold">{greeting()}{name ? `, ${name.split(" ")[0]}` : ""}</h1>
          <p className="mt-1 text-slate-600 dark:text-slate-400">
            {queue.isLoading ? "…" : <><b className="text-slate-900 dark:text-white">{dueNow}</b> reviews due · <b className="text-slate-900 dark:text-white">{newToday}</b> new cards today</>}
          </p>
        </div>
        <Link to="/study" className="btn btn-primary px-8 py-3 text-base">{dueNow + newToday > 0 ? "Study now" : "Open study"}</Link>
      </div>

      {noProgress && (
        <div className="rounded-2xl border border-cyan-300 bg-cyan-50 p-5 dark:border-cyan-800 dark:bg-cyan-950/40">
          <h2 className="font-semibold">Coming from Anki?</h2>
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
            Import your Ultimate Geography deck and your review history carries over, so you won't relearn what you already know.
          </p>
          <Link to="/settings#import" className="btn btn-outline mt-3">Import from Anki</Link>
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <section className="card p-5">
          <h2 className="mb-4 font-semibold">Progress</h2>
          <div className="space-y-3">
            {progress.map((p) => (
              <div key={p.type}>
                <div className="mb-1 flex justify-between text-sm">
                  <span>{CARD_TYPE_INFO[p.type as CardType].label}</span>
                  <span className="text-slate-500 tabular-nums">{p.mature} mastered · {p.seen}/{p.total} seen</span>
                </div>
                <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div className="bg-cyan-600" style={{ width: `${(p.mature / Math.max(1, p.total)) * 100}%` }} />
                  <div className="bg-cyan-300 dark:bg-cyan-800" style={{ width: `${((p.seen - p.mature) / Math.max(1, p.total)) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">Mastered = you'd remember it for 3+ weeks.</p>
        </section>

        <section className="card p-5">
          <h2 className="mb-4 font-semibold">Your trickiest cards</h2>
          {weakest.length === 0 ? (
            <p className="text-sm text-slate-500">Cards you miss repeatedly show up here.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {weakest.map((w) => {
                const c = catalog?.byId.get(w.entity_id);
                if (!c) return null;
                return (
                  <li key={w.entity_id + w.card_type} className="flex items-center gap-3 py-1.5 text-sm">
                    <Flag country={c} height={16} />
                    <Link to={`/explore?c=${c.id}`} className="flex-1 truncate hover:underline">{c.name}</Link>
                    <span className="text-xs text-slate-500">{CARD_TYPE_INFO[w.card_type].label}</span>
                    <span className="w-16 text-right text-xs text-red-600 tabular-nums">{w.lapses} misses</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="card p-5">
        <h2 className="mb-3 font-semibold">Activity</h2>
        <Heatmap days={history.data?.days ?? []} />
      </section>
    </div>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function Heatmap({ days }: { days: { day: number; n: number }[] }) {
  const weeks = 26;
  const today = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60_000) / 86_400_000);
  const counts = new Map(days.map((d) => [d.day, d.n]));
  const start = today - weeks * 7 + 1 - ((new Date().getDay() + 6) % 7);
  const cells = [];
  let total = 0;
  for (let d = start; d <= today; d++) {
    const n = counts.get(d) ?? 0;
    total += n;
    const lvl = n === 0 ? 0 : n < 10 ? 1 : n < 30 ? 2 : n < 60 ? 3 : 4;
    cells.push(<div key={d} title={`${new Date(d * 86_400_000).toISOString().slice(0, 10)}: ${n} reviews`} className={`h-3 w-3 rounded-[3px] ${["bg-slate-200 dark:bg-slate-800", "bg-cyan-200 dark:bg-cyan-900", "bg-cyan-400 dark:bg-cyan-700", "bg-cyan-600 dark:bg-cyan-500", "bg-cyan-800 dark:bg-cyan-300"][lvl]}`} />);
  }
  return (
    <div>
      <div className="grid grid-flow-col grid-rows-7 gap-[3px] overflow-x-auto pb-1" style={{ gridAutoColumns: "12px" }}>{cells}</div>
      <p className="mt-2 text-xs text-slate-500">{total.toLocaleString()} reviews in the last {weeks} weeks</p>
    </div>
  );
}
