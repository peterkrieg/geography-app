import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CardRow, type Settings as S } from "../lib/api";
import { Flag } from "../components/Flag";
import { useCatalog } from "../lib/data";
import { CARD_TYPES, CARD_TYPE_INFO, hasCard, type CardType } from "../shared/cards";
import { parseAnki, replayAnki, type AnkiParseResult } from "../lib/anki";
import { signOut } from "../lib/auth";
import { setAutoplay, useAutoplay } from "../lib/audio";

function SoundSettings() {
  const on = useAutoplay();
  return (
    <section className="card space-y-2 p-6">
      <h2 className="text-lg font-semibold">Sound</h2>
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1" checked={on} onChange={(e) => setAutoplay(e.target.checked)} />
        <span>
          Say names out loud while studying
          <span className="block text-sm text-slate-500">Country and capital names play as a card appears, or once you've answered if the name is the answer. The 🔊 button replays them. Saved on this device.</span>
        </span>
      </label>
    </section>
  );
}

/** Cards retired with "I know this", with a way to bring each back. */
function RetiredCards() {
  const qc = useQueryClient();
  const { data: catalog } = useCatalog();
  const cards = useQuery({ queryKey: ["cards"], queryFn: () => api<{ cards: CardRow[] }>("/cards") });
  const restore = useMutation({
    mutationFn: (key: string) => api("/cards/suspend", { method: "POST", json: { key, suspended: false } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["cards"] }); qc.invalidateQueries({ queryKey: ["queue"] }); },
  });
  const retired = (cards.data?.cards ?? []).filter((c) => c.suspended);
  if (!catalog || !retired.length) return null;
  return (
    <section className="card space-y-3 p-6">
      <h2 className="text-lg font-semibold">Retired cards <span className="text-sm font-normal text-slate-500">({retired.length})</span></h2>
      <p className="text-sm text-slate-500">Cards you marked "I know this". They never come up for review.</p>
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {retired.map((r) => {
          const c = catalog.byId.get(r.entity_id);
          if (!c) return null;
          const key = `${r.entity_id}:${r.card_type}`;
          return (
            <li key={key} className="flex items-center gap-3 py-1.5 text-sm">
              <Flag country={c} height={16} />
              <span className="flex-1 truncate">{c.name}</span>
              <span className="text-xs text-slate-500">{CARD_TYPE_INFO[r.card_type].label}</span>
              <button className="btn btn-ghost px-2 py-1 text-xs" disabled={restore.isPending} onClick={() => restore.mutate(key)}>Bring back</button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const PACK_INFO: Record<string, { label: string; desc: string }> = {
  core: { label: "Countries", desc: "193 UN members plus Vatican City, Palestine, Taiwan and Kosovo" },
  territories: { label: "Notable territories", desc: "Greenland, Puerto Rico, Hong Kong, the UK nations, French Polynesia…" },
};

export function Settings({ email }: { email?: string }) {
  const qc = useQueryClient();
  const { data: catalog } = useCatalog();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<S>("/settings") });
  const [draft, setDraft] = useState<S | null>(null);
  useEffect(() => { if (settings.data && !draft) setDraft(settings.data); }, [settings.data, draft]);
  const save = useMutation({
    mutationFn: (s: S) => api<S>("/settings", { method: "PUT", json: s }),
    onSuccess: (s) => { qc.setQueryData(["settings"], s); qc.invalidateQueries({ queryKey: ["queue"] }); },
  });
  const reset = useMutation({
    mutationFn: () => api("/progress", { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries(),
  });

  useEffect(() => {
    if (window.location.hash === "#import") document.getElementById("import")?.scrollIntoView();
  }, []);

  if (!draft || !catalog) return <div className="p-8 text-center text-slate-500">Loading…</div>;
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings.data);
  const count = (pack: string) => catalog.countries.filter((c) => c.pack === pack).length;
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const totalCards = catalog.countries
    .filter((c) => draft.packs.includes(c.pack))
    .reduce((n, c) => n + draft.cardTypes.filter((t) => hasCard(c, t)).length, 0);

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-6">
      <section className="card space-y-5 p-6">
        <h2 className="text-lg font-semibold">What to learn</h2>
        <div className="space-y-2">
          {Object.entries(PACK_INFO).map(([id, p]) => (
            <label key={id} className="flex items-start gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <input type="checkbox" className="mt-1" checked={draft.packs.includes(id)} onChange={() => setDraft({ ...draft, packs: toggle(draft.packs, id) })} />
              <span>
                <span className="font-medium">{p.label}</span> <span className="text-sm text-slate-500">({count(id)})</span>
                <span className="block text-sm text-slate-500">{p.desc}</span>
              </span>
            </label>
          ))}
        </div>
        <div>
          <div className="mb-2 text-sm font-medium">Card types</div>
          <div className="flex flex-wrap gap-2">
            {CARD_TYPES.map((t) => (
              <button
                key={t}
                onClick={() => setDraft({ ...draft, cardTypes: toggle(draft.cardTypes, t as CardType) })}
                className={`rounded-full border px-3 py-1.5 text-sm ${draft.cardTypes.includes(t) ? "border-cyan-600 bg-cyan-50 text-cyan-900 dark:bg-cyan-950 dark:text-cyan-100" : "border-slate-300 text-slate-500 dark:border-slate-700"}`}
              >
                {CARD_TYPE_INFO[t].label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">{totalCards} cards in total.</p>
        </div>
        <label className="block">
          <span className="text-sm font-medium">New cards per day: {draft.newPerDay}</span>
          <input type="range" min={0} max={60} step={1} value={draft.newPerDay} onChange={(e) => setDraft({ ...draft, newPerDay: Number(e.target.value) })} className="w-full" />
        </label>
        <label className="block">
          <span className="text-sm font-medium">Target retention: {Math.round(draft.retention * 100)}%</span>
          <input type="range" min={0.8} max={0.95} step={0.01} value={draft.retention} onChange={(e) => setDraft({ ...draft, retention: Number(e.target.value) })} className="w-full" />
          <span className="text-xs text-slate-500">Higher means more reviews. 90% is a good default.</span>
        </label>
        <button className="btn btn-primary" disabled={!dirty || save.isPending} onClick={() => save.mutate(draft)}>
          {save.isPending ? "Saving…" : dirty ? "Save settings" : "Saved"}
        </button>
      </section>

      <SoundSettings />

      <RetiredCards />

      <AnkiImport retention={draft.retention} />

      <section className="card space-y-3 p-6">
        <h2 className="text-lg font-semibold">Account</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">Signed in as {email}</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-outline" onClick={() => signOut().then(() => { qc.clear(); window.location.href = "/"; })}>Sign out</button>
          <button
            className="btn btn-ghost text-red-600"
            onClick={() => { if (confirm("Delete all your review history and progress? This cannot be undone.")) reset.mutate(); }}
          >
            Reset all progress
          </button>
        </div>
      </section>
    </div>
  );
}

function AnkiImport({ retention }: { retention: number }) {
  const qc = useQueryClient();
  const { data: catalog } = useCatalog();
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<AnkiParseResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ cards: number; logs: number } | null>(null);
  const [mapSeedsLocate, setMapSeedsLocate] = useState(true);
  const [keepSuspensions, setKeepSuspensions] = useState(false);

  const analyse = async (f: File, seed = mapSeedsLocate) => {
    if (!catalog) return;
    setFile(f); setError(null); setParsed(null); setDone(null); setBusy("Reading your collection…");
    try { setParsed(await parseAnki(f, catalog.countries, { mapSeedsLocate: seed })); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  };

  const run = async () => {
    if (!parsed) return;
    setBusy("Replaying your history through FSRS…");
    setError(null);
    try {
      const payload = await replayAnki(parsed, retention, keepSuspensions);
      setBusy(`Uploading ${payload.cards.length} cards and ${payload.logs.length.toLocaleString()} reviews…`);
      setDone(await api<{ cards: number; logs: number }>("/import/anki", { method: "POST", json: payload }));
      qc.invalidateQueries();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const byType = parsed ? Object.entries(parsed.cards.reduce<Record<string, number>>((m, c) => ({ ...m, [c.type]: (m[c.type] ?? 0) + 1 }), {})) : [];
  const suspended = parsed?.cards.filter((c) => c.suspended).length ?? 0;

  return (
    <section id="import" className="card space-y-4 p-6">
      <div>
        <h2 className="text-lg font-semibold">Import from Anki</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Bring your <b>Ultimate Geography</b> history across. In Anki: <i>File → Export → Anki Deck Package</i>, tick <i>Include scheduling information</i>.
          Your file is read in this browser; only the matched cards and review history are uploaded.
        </p>
      </div>
      <input type="file" accept=".apkg,.colpkg,.anki2,.anki21" onChange={(e) => e.target.files?.[0] && analyse(e.target.files[0])} className="block text-sm" />
      {busy && <p className="text-sm text-cyan-700 dark:text-cyan-400">{busy}</p>}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200">{error}</p>}
      {parsed && !done && (
        <div className="space-y-3 text-sm">
          <p>
            Found <b>{parsed.notesMatched}</b> countries with <b>{parsed.cards.length}</b> studied cards and <b>{parsed.reviewCount.toLocaleString()}</b> reviews
            ({byType.map(([t, n]) => `${n} ${CARD_TYPE_INFO[t as CardType].label.toLowerCase()}`).join(", ")}).
          </p>
          {parsed.notesUnmatched.length > 0 && (
            <details>
              <summary className="cursor-pointer text-slate-500">{parsed.notesUnmatched.length} notes not imported (seas, regions and territories not in Geo yet)</summary>
              <p className="mt-1 text-xs text-slate-500">{parsed.notesUnmatched.join(", ")}</p>
            </details>
          )}
          {parsed.skippedTemplates.length > 0 && <p className="text-xs text-slate-500">Skipped card types with no Geo equivalent: {parsed.skippedTemplates.join(", ")}.</p>}
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={mapSeedsLocate} onChange={(e) => { setMapSeedsLocate(e.target.checked); if (file) analyse(file, e.target.checked); }} />
            <span>Use your Map history for both <i>Identify</i> and <i>Locate</i> cards (recommended: same knowledge, two directions).</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={keepSuspensions} onChange={(e) => setKeepSuspensions(e.target.checked)} />
            <span>Keep all my Anki suspensions ({suspended} cards). Leave unticked to bring back the ones you suspended because they were hard (you couldn't zoom in Anki). Cards you suspended right after rating them Easy stay retired either way.</span>
          </label>
          <button className="btn btn-primary" disabled={!!busy} onClick={run}>Import</button>
          <p className="text-xs text-slate-500">Importing again is safe: cards keep whichever version was reviewed most recently.</p>
        </div>
      )}
      {done && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900 dark:bg-green-950/40 dark:text-green-100">Imported {done.cards} cards and {done.logs.toLocaleString()} reviews. Your dashboard now reflects your Anki history.</p>}
    </section>
  );
}
