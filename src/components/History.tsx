import { useState } from "react";
import type { Country } from "../shared/data-types";

/** A few sentences of history up front; the rest of the Factbook background behind "Read more". */
export function History({ country: c }: { country: Country }) {
  const [open, setOpen] = useState(false);
  const paras = c.history?.paragraphs ?? [];
  if (!paras.length) return null;
  const sentences = paras[0]!.match(/[^.!?]+(?:[.!?]+["”’)]?|$)\s*/g) ?? [paras[0]!];
  // Take sentences until ~60 words, at least two.
  let preview = "", words = 0, i = 0;
  for (; i < sentences.length && (i < 2 || words < 60); i++) { preview += sentences[i]; words += sentences[i]!.split(/\s+/).length; }
  const hasMore = i < sentences.length || paras.length > 1;
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">History</h3>
      <div className="space-y-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
        {open ? paras.map((p, k) => <p key={k}>{p}</p>) : <p>{preview.trim()}</p>}
      </div>
      <p className="mt-1 text-[11px] text-slate-400">
        {hasMore && <button className="mr-2 text-cyan-700 hover:underline dark:text-cyan-400" onClick={() => setOpen(!open)}>{open ? "Show less" : "Read more"}</button>}
        CIA World Factbook (final 2026 edition)
      </p>
    </div>
  );
}
