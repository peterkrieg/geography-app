import { useEffect, useMemo, useRef, useState } from "react";
import type { Topology } from "topojson-specification";
import type { Country } from "../shared/data-types";
import type { CardType } from "../shared/cards";
import type { Catalog } from "../lib/data";
import type { Outcome } from "../lib/grading";
import { WorldMap, type Marker, type UnitProps } from "../components/WorldMap";
import { LanguageList } from "../components/LanguageList";
import { AnswerInput } from "../components/AnswerInput";
import { Flag } from "../components/Flag";
import { countryNames, findCountry, findTrap, matchAnswer, normalize } from "../lib/answer";

export interface CardProps {
  country: Country;
  catalog: Catalog;
  world: Topology;
  pool: Country[]; // entities in the user's enabled packs
  fsrs?: { stability: number; reps: number; lapses: number; state: number } | null;
  revealed: boolean;
  onAnswer: (o: Outcome) => void;
  /** Flag options picked ahead of time (so their images can be preloaded). */
  flagChoices?: Country[];
}

/** The four flags offered for "Which is the flag of X?", in display order. */
export const pickFlagChoices = (c: Country, countries: Country[]) => shuffle([c, ...flagDistractors(c, countries, 3)]);

export function StudyCard(props: CardProps & { type: CardType }) {
  switch (props.type) {
    case "locate": return <LocateCard {...props} />;
    case "identify": return <IdentifyCard {...props} />;
    case "capital": return <CapitalCard {...props} />;
    case "flag": return <FlagCard {...props} />;
    case "languages": return <LanguagesCard {...props} />;
  }
}

const useTimer = () => {
  const start = useRef(performance.now());
  return () => Math.round(performance.now() - start.current);
};

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

function Prompt({ kicker, children, sub }: { kicker: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="mb-3">
      <div className="text-xs font-semibold tracking-wider text-slate-500 uppercase">{kicker}</div>
      <div className="text-2xl font-bold sm:text-3xl">{children}</div>
      {sub && <div className="mt-0.5 text-sm text-slate-500">{sub}</div>}
    </div>
  );
}

function kindNote(c: Country, byId: Map<string, Country>) {
  if (!c.parent) return undefined;
  const p = byId.get(c.parent)?.name;
  return c.kind === "constituent" ? `Part of the ${p}` : c.kind === "disputed" ? "Disputed territory" : `Territory of ${p}`;
}

/** Microstates are drawn as markers. Show all of them in the pool so a marker never gives the answer away. */
function tinyMarkers(pool: Country[], cls: (id: string) => string | undefined): Marker[] {
  return pool.filter((c) => c.map.tiny).map((c) => ({ id: c.id, coord: c.map.label, className: cls(c.id) }));
}

const isUnitOf = (c: Country, p: UnitProps) => p.e === c.id || c.map.units.includes(p.u) || c.map.accept.includes(p.u);

// ------------------------------------------------------------------ Locate: click it on the map
function LocateCard({ country: c, catalog, world, pool, revealed, onAnswer }: CardProps) {
  const elapsed = useTimer();
  const [picked, setPicked] = useState<{ unit?: string; entity?: string; name: string; correct: boolean } | null>(null);

  const answer = (p: { unit?: string; entity?: string; name: string; correct: boolean }) => {
    if (revealed) return;
    setPicked(p);
    onAnswer({ correct: p.correct, answer: p.name, durationMs: elapsed() });
  };
  const wrongEntity = picked && !picked.correct ? (picked.entity ? catalog.byId.get(picked.entity) : undefined) : undefined;

  return (
    <div>
      <Prompt kicker="Where is" sub={kindNote(c, catalog.byId)}>{c.name}</Prompt>
      <WorldMap
        world={world}
        className="aspect-[96/50] max-h-[68vh] w-full"
        onUnitClick={revealed ? undefined : (p) => answer({ unit: p.u, entity: p.e ?? p.o, name: p.n, correct: isUnitOf(c, p) })}
        onMarkerClick={revealed ? undefined : (id) => answer({ entity: id, name: catalog.byId.get(id)?.name ?? id, correct: id === c.id })}
        unitClass={(p) => {
          if (!revealed) return undefined;
          if (isUnitOf(c, p)) return picked?.correct ? "good" : "target";
          if (picked && !picked.correct && (p.u === picked.unit || (wrongEntity && p.e === wrongEntity.id))) return "bad";
          return undefined;
        }}
        markers={tinyMarkers(pool, (id) =>
          !revealed ? undefined : id === c.id ? (picked?.correct ? "good" : "target") : id === picked?.entity && !picked.correct ? "bad" : undefined,
        )}
        showTitles={revealed}
      />
      {revealed && picked && !picked.correct && (
        <p className="mt-2 text-sm">
          You clicked <b className="text-red-600 dark:text-red-400">{picked.name}</b>
          {wrongEntity && c.neighbors.includes(wrongEntity.id) ? ", a neighbour." : "."}{" "}
          <b className="text-amber-600">{c.name}</b> is highlighted.
        </p>
      )}
      {!revealed && <p className="mt-2 text-xs text-slate-500">Small countries and islands are drawn as circles.</p>}
    </div>
  );
}

// ------------------------------------------------------------------ Identify: name the highlighted country
function IdentifyCard({ country: c, catalog, world, pool, revealed, onAnswer }: CardProps) {
  const elapsed = useTimer();
  const [said, setSaid] = useState<{ text: string; other?: Country; correct: boolean } | null>(null);
  const names = useMemo(() => pool.map((x) => x.name).sort(), [pool]);

  const submit = (text: string) => {
    const m = matchAnswer(text, countryNames(c));
    const other = m.ok ? undefined : findCountry(text, catalog.countries);
    setSaid({ text, other, correct: m.ok });
    onAnswer({ correct: m.ok, nearMiss: m.ok && !m.exact, answer: text, durationMs: elapsed() });
  };

  return (
    <div>
      <Prompt kicker="Name this" sub={revealed ? undefined : "Type the highlighted country or territory"}>{revealed ? c.name : "?"}</Prompt>
      <WorldMap
        world={world}
        className="aspect-[96/50] max-h-[68vh] w-full"
        focusUnits={[...c.map.units, ...(said?.other ? said.other.map.units : [])]}
        focusKey={`${c.id}-${said?.other?.id ?? ""}`}
        focusPad={said?.other ? 0.4 : 1.6}
        animateFocus={false}
        unitClass={(p) => (isUnitOf(c, p) ? (revealed && said?.correct ? "good" : "target") : said?.other && p.e === said.other.id ? "bad" : undefined)}
        markers={[
          ...(c.map.tiny ? [{ id: c.id, coord: c.map.label, className: revealed && said?.correct ? "good" : "target" }] : []),
          ...(said?.other?.map.tiny ? [{ id: said.other.id, coord: said.other.map.label, className: "bad" }] : []),
        ]}
        showTitles={revealed}
      />
      <div className="mt-3">
        {!revealed ? (
          <AnswerInput onSubmit={submit} suggestions={names} placeholder="Country name…" />
        ) : (
          said && !said.correct && (
            <p className="text-sm">
              You said <b className="text-red-600 dark:text-red-400">{said.text}</b>
              {said.other ? <> (shown in red)</> : null}. This is <b>{c.name}</b>.
            </p>
          )
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Capital
function CapitalCard({ country: c, catalog, world, revealed, onAnswer }: CardProps) {
  const elapsed = useTimer();
  const [said, setSaid] = useState<{ text: string; correct: boolean; nearMiss: boolean; trap?: string; capitalOf?: Country } | null>(null);
  const cap = c.capital!;

  const submit = (text: string) => {
    const m = matchAnswer(text, cap.answers);
    const trap = m.ok ? undefined : findTrap(text, c)?.text;
    const capitalOf = m.ok ? undefined : catalog.countries.find((x) => x.id !== c.id && x.capital?.answers.some((a) => normalize(a) === normalize(text)));
    setSaid({ text, correct: m.ok, nearMiss: m.ok && !m.exact, trap, capitalOf });
    onAnswer({ correct: m.ok, nearMiss: m.ok && !m.exact, answer: text, durationMs: elapsed() });
  };

  return (
    <div>
      <Prompt kicker="Capital of" sub={kindNote(c, catalog.byId)}>
        <span className="inline-flex items-center gap-3">{c.name} <Flag country={c} height={28} /></span>
      </Prompt>
      <WorldMap
        world={world}
        className="aspect-[96/50] max-h-[68vh] w-full"
        focusUnits={c.map.units}
        focusKey={c.id}
        focusPad={0.6}
        animateFocus={false}
        unitClass={(p) => (isUnitOf(c, p) ? "target" : undefined)}
        markers={c.map.tiny ? [{ id: c.id, coord: c.map.label, className: "target" }] : []}
        pins={revealed && cap.coord ? [{ coord: cap.coord, label: cap.answers[0], kind: "capital" }] : []}
      />
      <div className="mt-3 space-y-2">
        {!revealed ? (
          <>
            <AnswerInput onSubmit={submit} placeholder="Capital city…" />
            {c.capitalHint && c.capitalHint !== "Sovereign country" && <p className="text-xs text-slate-500">Hint: {c.capitalHint}</p>}
          </>
        ) : (
          <div className="space-y-1 text-sm">
            <p className="text-lg">
              <b>{cap.answers[0]}</b>
              {cap.answers.length > 1 && <span className="text-slate-500"> (also accepted: {cap.answers.slice(1).join(", ")})</span>}
            </p>
            {said && !said.correct && <p>You said <b className="text-red-600 dark:text-red-400">{said.text}</b>{said.capitalOf ? <>, the capital of {said.capitalOf.name}</> : null}.</p>}
            {said?.nearMiss && <p className="text-slate-500">Accepted, but check the spelling.</p>}
            {said?.trap && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-900 dark:bg-red-950/40 dark:text-red-100">⚠ {said.trap}</p>}
            {cap.note && <p className="text-slate-600 dark:text-slate-400">{cap.note}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Flag
function jaccard(a: string[], b: string[]) {
  const s = new Set([...a, ...b]);
  return s.size ? a.filter((x) => b.includes(x)).length / s.size : 0;
}

/** Wrong answers that are actually confusable: known look-alikes, then flags with the same colours nearby. */
export function flagDistractors(c: Country, candidates: Country[], n: number): Country[] {
  const withFlag = candidates.filter((x) => x.flag && x.id !== c.id);
  const similar = shuffle(withFlag.filter((x) => c.flag!.similar.some((s) => s.id === x.id)));
  const scored = withFlag
    .filter((x) => !similar.includes(x))
    .map((x) => ({
      x,
      s:
        jaccard(c.flag!.colors, x.flag!.colors) * 2 +
        (Math.abs(x.flag!.aspect - c.flag!.aspect) < 0.15 ? 0.3 : 0) +
        (x.subregion === c.subregion ? 0.5 : 0) +
        (x.region === c.region ? 0.2 : 0) +
        Math.random() * 0.5,
    }))
    .sort((a, b) => b.s - a.s)
    .map((s) => s.x);
  return [...similar, ...scored].slice(0, n);
}

function FlagCard({ country: c, catalog, pool, fsrs, revealed, onAnswer, flagChoices }: CardProps) {
  const elapsed = useTimer();
  // New and shaky cards: pick the flag among look-alikes. Once it's stable: recall the country from the flag.
  const mode = !fsrs || fsrs.stability < 7 ? "choose" : "recall";
  const options = useMemo(() => flagChoices ?? pickFlagChoices(c, catalog.countries), [c, catalog, flagChoices]);
  const [picked, setPicked] = useState<Country | null>(null);
  const [said, setSaid] = useState<{ text: string; other?: Country; correct: boolean } | null>(null);
  const names = useMemo(() => pool.map((x) => x.name).sort(), [pool]);

  if (mode === "choose") {
    const choose = (x: Country) => {
      if (revealed) return;
      setPicked(x);
      onAnswer({ correct: x.id === c.id, answer: x.name, durationMs: elapsed() });
    };
    const note = picked && picked.id !== c.id ? c.flag!.similar.find((s) => s.id === picked.id)?.note : undefined;
    return (
      <div>
        <Prompt kicker="Which is the flag of" sub={kindNote(c, catalog.byId)}>{c.name}</Prompt>
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {options.map((x, i) => {
            const state = !revealed ? "" : x.id === c.id ? "ring-4 ring-green-600" : x.id === picked?.id ? "ring-4 ring-red-600" : "opacity-50";
            return (
              <button
                key={x.id}
                onClick={() => choose(x)}
                disabled={revealed}
                className={`card flex flex-col items-center justify-center gap-2 p-3 transition sm:p-5 ${!revealed ? "hover:border-cyan-500 hover:shadow-md" : ""} ${state}`}
              >
                <Flag country={x} height={72} className="max-w-full object-contain" />
                <span className={`text-sm ${revealed ? "" : "invisible"}`}>{x.name}</span>
                {!revealed && <span className="kbd hidden sm:inline">{i + 1}</span>}
              </button>
            );
          })}
        </div>
        <KeyChoice n={options.length} disabled={revealed} onPick={(i) => choose(options[i]!)} />
        {revealed && note && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950/40">How to tell them apart: {c.name}'s flag vs {picked!.name}: {note}</p>}
        {revealed && c.flag?.note && <p className="mt-2 text-sm text-slate-500">{c.flag.note}</p>}
      </div>
    );
  }

  const submit = (text: string) => {
    const m = matchAnswer(text, countryNames(c));
    setSaid({ text, other: m.ok ? undefined : findCountry(text, catalog.countries), correct: m.ok });
    onAnswer({ correct: m.ok, nearMiss: m.ok && !m.exact, answer: text, durationMs: elapsed() });
  };
  const other = said?.other;
  return (
    <div>
      <Prompt kicker="Whose flag is this?">{revealed ? c.name : "?"}</Prompt>
      <div className="flex flex-wrap items-end justify-center gap-6 py-4">
        <div className="text-center">
          <Flag country={c} height={140} className="max-w-full" />
        </div>
        {revealed && other?.flag && (
          <div className="text-center">
            <Flag country={other} height={90} />
            <div className="mt-1 text-sm text-red-600 dark:text-red-400">{other.name} (your answer)</div>
          </div>
        )}
      </div>
      {!revealed ? (
        <AnswerInput onSubmit={submit} suggestions={names} placeholder="Country name…" />
      ) : (
        <>
          {said && !said.correct && other && c.flag!.similar.find((s) => s.id === other.id)?.note && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950/40">Tell apart: {c.flag!.similar.find((s) => s.id === other.id)!.note}</p>
          )}
          {c.flag?.note && <p className="mt-2 text-sm text-slate-500">{c.flag.note}</p>}
        </>
      )}
    </div>
  );
}

function KeyChoice({ n, disabled, onPick }: { n: number; disabled: boolean; onPick: (i: number) => void }) {
  useKey((k) => {
    const i = Number(k) - 1;
    if (!disabled && i >= 0 && i < n) onPick(i);
  });
  return null;
}

function useKey(fn: (key: string) => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      ref.current(e.key);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
}

// ------------------------------------------------------------------ Languages
const COMMON = ["en", "fr", "es", "ar", "pt", "ru", "de", "zh", "sw", "it", "nl", "tr", "fa", "hi", "ms"];

function LanguagesCard({ country: c, catalog, revealed, onAnswer }: CardProps) {
  const elapsed = useTimer();
  const L = c.languages;
  const nameOf = (code: string) => L.spoken.find((l) => l.code === code)?.name ?? L.official.find((l) => l.code === code)?.name ?? code;
  const quiz = L.answers.map((code) => ({ code, name: nameOf(code) }));
  const options = useMemo(() => {
    const names = new Map<string, string>();
    const add = (code: string, name: string) => { if (!L.answers.includes(code) && !names.has(code) && !code.startsWith("x-")) names.set(code, name); };
    // Best traps first: this country's other notable languages (English in Pakistan, Pashto, Sindhi…).
    for (const l of L.spoken) if ((l.speakers ?? 0) >= 5 || l.status === "official") add(l.code, l.name);
    const neighbors = c.neighbors.map((id) => catalog.byId.get(id)).filter(Boolean) as Country[];
    const region = catalog.countries.filter((x) => x.subregion === c.subregion && x.id !== c.id);
    for (const x of shuffle([...neighbors, ...region])) for (const code of x.languages.answers) add(code, x.languages.spoken.find((l) => l.code === code)?.name ?? code);
    const anyName = (code: string) => catalog.countries.flatMap((x) => x.languages.spoken).find((l) => l.code === code)?.name ?? code;
    for (const code of shuffle(COMMON)) add(code, anyName(code));
    const own = [...names.entries()].filter(([code]) => L.spoken.some((l) => l.code === code)).slice(0, 3);
    const rest = shuffle([...names.entries()].filter(([code]) => !own.some(([o]) => o === code)));
    const want = Math.min(8, Math.max(6, quiz.length + 4));
    const distractors = [...own, ...rest].slice(0, want - quiz.length).map(([code, name]) => ({ code, name }));
    return shuffle([...quiz, ...distractors]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);
  const [sel, setSel] = useState<string[]>([]);

  const check = () => {
    if (revealed) return;
    const right = sel.filter((s) => L.answers.includes(s));
    const wrong = sel.filter((s) => !L.answers.includes(s));
    const correct = wrong.length === 0 && right.length === quiz.length;
    const partial = !correct && wrong.length === 0 && right.length > 0;
    onAnswer({ correct, partial, answer: sel.join(","), durationMs: elapsed() });
  };

  return (
    <div>
      <Prompt kicker="Most spoken language(s) in" sub={kindNote(c, catalog.byId)}>
        <span className="inline-flex items-center gap-3">{c.name} <Flag country={c} height={28} /></span>
      </Prompt>
      <p className="mb-3 text-sm text-slate-500">Languages more than half the people speak (or the most spoken one). Select all that apply.</p>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const on = sel.includes(o.code);
          const isRight = L.answers.includes(o.code);
          const cls = !revealed
            ? on ? "border-cyan-600 bg-cyan-50 text-cyan-900 dark:bg-cyan-950 dark:text-cyan-100" : "hover:border-slate-400"
            : isRight && on ? "border-green-600 bg-green-50 text-green-900 dark:bg-green-950 dark:text-green-100"
            : isRight ? "border-amber-500 border-dashed text-amber-800 dark:text-amber-300"
            : on ? "border-red-500 bg-red-50 text-red-900 line-through dark:bg-red-950 dark:text-red-100" : "opacity-40";
          return (
            <button
              key={o.code}
              disabled={revealed}
              onClick={() => setSel((s) => (on ? s.filter((x) => x !== o.code) : [...s, o.code]))}
              className={`rounded-full border border-slate-300 px-4 py-2 text-sm font-medium transition dark:border-slate-700 ${cls}`}
            >
              {o.name}{revealed && isRight && !on && sel.length ? " (missed)" : ""}
            </button>
          );
        })}
      </div>
      {!revealed ? (
        <button className="btn btn-primary mt-4" disabled={!sel.length} onClick={check}>Check <span className="kbd border-white/30 bg-white/10 text-white">↵</span></button>
      ) : (
        <div className="mt-5 space-y-2">
          <LanguageList country={c} limit={6} />
          {L.note && <p className="text-sm text-slate-500">{L.note}</p>}
        </div>
      )}
      <EnterKey disabled={revealed || !sel.length} onEnter={check} />
    </div>
  );
}

function EnterKey({ disabled, onEnter }: { disabled: boolean; onEnter: () => void }) {
  useKey((k) => { if (k === "Enter" && !disabled) onEnter(); });
  return null;
}
