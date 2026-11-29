import type { Pron } from "../shared/data-types";
import { say } from "../lib/audio";

/** 🔊 replay button plus the respelling (or IPA), for one name. */
export function Say({ pron, name, className = "" }: { pron?: Pron; name: string; className?: string }) {
  if (!pron?.audio && !pron?.respell && !pron?.ipa) return null;
  return (
    <span className={`inline-flex items-center gap-1.5 align-middle text-sm font-normal text-slate-500 ${className}`}>
      {pron.audio && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); say(pron); }}
          className="rounded-full p-1 leading-none text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          title={`Hear "${name}"${pron.credit ? ` (recording: ${pron.credit})` : ""}`}
          aria-label={`Hear how to say ${name}`}
        >
          🔊
        </button>
      )}
      {(pron.respell || pron.ipa) && <span className="tracking-wide" title={pron.ipa && pron.respell ? pron.ipa : undefined}>{pron.respell ?? pron.ipa}</span>}
    </span>
  );
}
