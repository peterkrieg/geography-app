import { useEffect } from "react";
import { RATING_LABEL, type Rating } from "../lib/grading";

const STYLE: Record<Rating, string> = {
  1: "border-red-300 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950",
  2: "border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-900 dark:text-amber-300 dark:hover:bg-amber-950",
  3: "border-green-300 text-green-700 hover:bg-green-50 dark:border-green-900 dark:text-green-300 dark:hover:bg-green-950",
  4: "border-sky-300 text-sky-700 hover:bg-sky-50 dark:border-sky-900 dark:text-sky-300 dark:hover:bg-sky-950",
};
const RING: Record<Rating, string> = { 1: "ring-red-500", 2: "ring-amber-500", 3: "ring-green-600", 4: "ring-sky-500" };

/** Shown after an answer. The auto-suggested grade is highlighted; Enter accepts it, 1-4 override. */
export function GradeButtons({ suggested, onGrade }: { suggested: Rating; onGrade: (r: Rating) => void }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onGrade(suggested); }
      else if (["1", "2", "3", "4"].includes(e.key)) onGrade(Number(e.key) as Rating);
    };
    // Let the keypress that submitted the answer finish first.
    const t = setTimeout(() => window.addEventListener("keydown", h), 150);
    return () => { clearTimeout(t); window.removeEventListener("keydown", h); };
  }, [suggested, onGrade]);

  return (
    <div className="grid grid-cols-4 gap-2">
      {([1, 2, 3, 4] as Rating[]).map((r) => (
        <button
          key={r}
          onClick={() => onGrade(r)}
          className={`btn border bg-white py-3 dark:bg-slate-900 ${STYLE[r]} ${r === suggested ? `ring-2 ring-offset-1 dark:ring-offset-slate-950 ${RING[r]}` : ""}`}
        >
          {RATING_LABEL[r]} <span className="kbd hidden sm:inline">{r === suggested ? "↵" : r}</span>
        </button>
      ))}
    </div>
  );
}
