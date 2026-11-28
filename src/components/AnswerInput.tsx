import { useEffect, useMemo, useRef, useState } from "react";
import { normalize } from "../lib/answer";

/** Text input with optional autocomplete suggestions (country names); Enter submits. */
export function AnswerInput({
  onSubmit, suggestions, placeholder, disabled,
}: { onSubmit: (value: string) => void; suggestions?: string[]; placeholder?: string; disabled?: boolean }) {
  const [value, setValue] = useState("");
  const [sel, setSel] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!disabled) ref.current?.focus(); }, [disabled]);

  const matches = useMemo(() => {
    const v = normalize(value);
    if (!suggestions || v.length < 2) return [];
    const starts = suggestions.filter((s) => normalize(s).startsWith(v));
    const contains = suggestions.filter((s) => !starts.includes(s) && normalize(s).includes(v));
    return [...starts, ...contains].slice(0, 6);
  }, [value, suggestions]);

  const submit = (v: string) => { if (v.trim()) onSubmit(v.trim()); };

  return (
    <div className="relative">
      <input
        ref={ref}
        className="input py-3 text-lg"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="words"
        spellCheck={false}
        onChange={(e) => { setValue(e.target.value); setSel(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, matches.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
          else if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            submit(matches.length && normalize(matches[sel]!) !== normalize(value) && matches[sel] ? matches[sel]! : value);
          }
        }}
      />
      {matches.length > 0 && !disabled && (
        <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
          {matches.map((m, i) => (
            <li key={m}>
              <button
                type="button"
                className={`w-full px-3 py-2 text-left ${i === sel ? "bg-cyan-50 dark:bg-cyan-950" : "hover:bg-slate-50 dark:hover:bg-slate-800"}`}
                onMouseDown={(e) => { e.preventDefault(); submit(m); }}
              >
                {m}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
