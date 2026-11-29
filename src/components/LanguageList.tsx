import type { Country } from "../shared/data-types";

const fmt = (n: number) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10) + "%";

/**
 * What's actually spoken, most widely spoken first. The full bar is everyone who speaks it
 * (first or second language); the solid part is native speakers where the census says.
 */
export function LanguageList({ country: c, limit = 8 }: { country: Country; limit?: number }) {
  const L = c.languages;
  const rows = L.spoken.filter((l) => l.speakers != null || l.native != null).slice(0, limit);
  if (!rows.length) return null;
  const answers = new Set(L.answers);
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">Languages</h3>
      <ul className="space-y-1.5">
        {rows.map((l) => {
          const total = l.speakers ?? l.native ?? 0;
          return (
            <li key={l.code} className="text-sm">
              <div className="flex items-baseline gap-2">
                <span className={`min-w-0 truncate ${answers.has(l.code) ? "font-semibold" : ""}`}>{l.name}</span>
                {l.status === "official" && <Badge>official</Badge>}
                {l.status === "regional" && <Badge muted>regional</Badge>}
                {l.foreign && <Badge muted>second language</Badge>}
                <span className="ml-auto shrink-0 text-xs text-slate-500 tabular-nums">
                  {l.speakers != null && <>{fmt(l.speakers)} speak it</>}
                  {l.native != null && <>{l.speakers != null ? " · " : ""}{fmt(l.native)} native</>}
                </span>
              </div>
              <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div className="relative h-full rounded-full bg-cyan-600/35" style={{ width: `${Math.min(100, total)}%` }}>
                  {l.native != null && <div className="absolute inset-y-0 left-0 rounded-full bg-cyan-600" style={{ width: `${Math.min(100, (l.native / Math.max(total, 1)) * 100)}%` }} />}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[11px] text-slate-400">
        <b className="font-semibold">Bold</b> = the quiz answer (spoken by more than half, or the most spoken). Light bar: everyone who speaks it, incl. as a second language (Unicode CLDR)
        {rows.some((l) => l.native != null) && <>; dark bar: {L.nativeBasis ?? "native speakers"} (CIA World Factbook, final 2026 edition)</>}.
      </p>
    </div>
  );
}

function Badge({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <span className={`shrink-0 rounded px-1 py-px text-[10px] font-medium ${muted ? "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400" : "bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300"}`}>
      {children}
    </span>
  );
}
