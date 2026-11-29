import { useEffect } from "react";
import { RATING_LABEL, type Rating } from "../lib/grading";

/** Shown after an answer. The auto-suggested grade is highlighted; Enter accepts it, 1-4 override. */
export function GradeButtons({ suggested, onGrade }: { suggested: Rating; onGrade: (r: Rating) => void }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onGrade(suggested); }
      // preventDefault: grading mounts the next card synchronously and focuses its answer box,
      // so without it the browser would type this digit into that box.
      else if (["1", "2", "3", "4"].includes(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); onGrade(Number(e.key) as Rating); }
    };
    // Let the keypress that submitted the answer finish first.
    const t = setTimeout(() => window.addEventListener("keydown", h), 150);
    return () => { clearTimeout(t); window.removeEventListener("keydown", h); };
  }, [suggested, onGrade]);

  // Neutral buttons; only the suggested grade stands out, so the eye goes to "press Enter".
  return (
    <div className="grid grid-cols-4 gap-2">
      {([1, 2, 3, 4] as Rating[]).map((r) => (
        <button
          key={r}
          onClick={() => onGrade(r)}
          className={`btn py-3 ${r === suggested ? "btn-primary" : "btn-outline text-slate-700 dark:text-slate-300"}`}
        >
          {RATING_LABEL[r]}
          <span className={`hidden rounded px-1.5 text-[11px] font-medium sm:inline ${r === suggested ? "bg-white/20 text-white" : "border border-slate-300 text-slate-500 dark:border-slate-700 dark:text-slate-400"}`}>
            {r === suggested ? "↵" : r}
          </span>
        </button>
      ))}
    </div>
  );
}
