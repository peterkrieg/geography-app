import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, tz } from "../lib/api";

interface History { year: number; days: { date: string; n: number }[]; years: number[] }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const CELL = 11, GAP = 3, STEP = CELL + GAP, LEFT = 30, TOP = 18;

// GitHub's contribution greens, light and dark.
const LEVEL = [
  "fill-[#ebedf0] dark:fill-[#161b22]",
  "fill-[#9be9a8] dark:fill-[#0e4429]",
  "fill-[#40c463] dark:fill-[#006d32]",
  "fill-[#30a14e] dark:fill-[#26a641]",
  "fill-[#216e39] dark:fill-[#39d353]",
];

const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]!);
}

/** GitHub-style contribution calendar for one calendar year, with a year picker. */
export function ActivityCalendar() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const { data } = useQuery({
    queryKey: ["history", year],
    queryFn: () => api<History>(`/stats/history?tz=${tz()}&year=${year}`),
    placeholderData: (prev) => prev,
  });
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  const grid = useMemo(() => {
    const counts = new Map((data?.year === year ? data.days : []).map((d) => [d.date, d.n]));
    // Quartile thresholds over active days, like GitHub's levels.
    const active = [...counts.values()].filter((n) => n > 0).sort((a, b) => a - b);
    const q = (p: number) => active[Math.min(active.length - 1, Math.floor(p * active.length))] ?? 0;
    const cuts = [q(0.25), q(0.5), q(0.75)];
    const level = (n: number) => (n === 0 ? 0 : n <= cuts[0]! ? 1 : n <= cuts[1]! ? 2 : n <= cuts[2]! ? 3 : 4);

    const jan1 = new Date(year, 0, 1);
    const start = new Date(year, 0, 1 - jan1.getDay()); // Sunday on or before Jan 1
    const today = keyOf(new Date());
    const cells: { x: number; y: number; key: string; n: number; lvl: number; date: Date }[] = [];
    const months: { x: number; label: string }[] = [];
    let total = 0, week = 0;
    for (let d = new Date(start); d.getFullYear() <= year; d.setDate(d.getDate() + 1)) {
      const dow = d.getDay();
      // Month label on the first column whose Sunday falls in that month (Jan always on column 0).
      if (dow === 0) {
        const m = week === 0 ? 0 : d.getFullYear() === year ? d.getMonth() : -1;
        const last = months.at(-1);
        if (m >= 0 && (!last || (last.label !== MONTHS[m] && week - last.x >= 2))) months.push({ x: week, label: MONTHS[m]! });
      }
      if (d.getFullYear() === year) {
        const key = keyOf(d);
        if (key <= today) {
          const n = counts.get(key) ?? 0;
          total += n;
          cells.push({ x: week, y: dow, key, n, lvl: level(n), date: new Date(d) });
        }
      }
      if (dow === 6) week++;
    }
    const weeks = new Date(year, 11, 31).getDay() === 6 ? week : week + 1;
    return { cells, months, weeks, total };
  }, [data, year]);

  const years = [...new Set([thisYear, ...(data?.years ?? [])])].sort((a, b) => b - a);
  const width = LEFT + grid.weeks * STEP;
  const height = TOP + 7 * STEP;

  return (
    <div className="flex gap-4">
      <div className="min-w-0 flex-1">
        <h2 className="mb-2 text-base font-normal text-slate-700 dark:text-slate-300">
          {grid.total.toLocaleString()} review{grid.total === 1 ? "" : "s"} in {year === thisYear ? "the year so far" : year}
        </h2>
        <div ref={wrap} className="relative rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <div className="overflow-x-auto">
            <svg viewBox={`0 0 ${width} ${height}`} className="block w-full min-w-[640px] text-[10px]" style={{ maxWidth: width * 1.5 }} onMouseLeave={() => setTip(null)}>
              {grid.months.map((m, i) => (
                <text key={i} x={LEFT + m.x * STEP} y={10} className="fill-slate-500">{m.label}</text>
              ))}
              {[["Mon", 1], ["Wed", 3], ["Fri", 5]].map(([l, r]) => (
                <text key={l} x={0} y={TOP + (r as number) * STEP + CELL - 2} className="fill-slate-500">{l}</text>
              ))}
              {grid.cells.map((c) => (
                <rect
                  key={c.key}
                  x={LEFT + c.x * STEP}
                  y={TOP + c.y * STEP}
                  width={CELL}
                  height={CELL}
                  rx={2}
                  className={`${LEVEL[c.lvl]} stroke-black/5 dark:stroke-white/5`}
                  onMouseEnter={(e) => {
                    const box = wrap.current!.getBoundingClientRect();
                    const r = (e.target as SVGRectElement).getBoundingClientRect();
                    setTip({
                      x: r.left - box.left + r.width / 2,
                      y: r.top - box.top,
                      text: `${c.n === 0 ? "No" : c.n.toLocaleString()} review${c.n === 1 ? "" : "s"} on ${MONTHS_LONG[c.date.getMonth()]} ${ordinal(c.date.getDate())}.`,
                    });
                  }}
                />
              ))}
            </svg>
          </div>
          <div className="mt-2 flex items-center justify-end gap-1 text-[11px] text-slate-500">
            Less
            <svg width={5 * STEP} height={CELL}>
              {LEVEL.map((cls, i) => <rect key={i} x={i * STEP} width={CELL} height={CELL} rx={2} className={`${cls} stroke-black/5 dark:stroke-white/5`} />)}
            </svg>
            More
          </div>
          {tip && (
            <div
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md bg-slate-800 px-2 py-1 text-xs whitespace-nowrap text-white shadow-lg"
              style={{ left: tip.x, top: tip.y - 6 }}
            >
              {tip.text}
            </div>
          )}
        </div>
      </div>
      <ul className="flex shrink-0 flex-col gap-1 pt-8">
        {years.map((y) => (
          <li key={y}>
            <button
              onClick={() => setYear(y)}
              className={`w-20 rounded-md px-3 py-1.5 text-left text-xs ${y === year ? "bg-cyan-700 font-semibold text-white dark:bg-cyan-600" : "text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"}`}
            >
              {y}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
