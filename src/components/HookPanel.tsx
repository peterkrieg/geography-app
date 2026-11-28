import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type HookRow } from "../lib/api";
import type { Country, Fact } from "../shared/data-types";

const KIND_LABEL: Record<string, string> = {
  shape: "Shape", sequence: "Sequence", sound: "Sounds like", trap: "Trap", difference: "Tell apart",
  family: "Flag family", rule: "Rule", story: "Story",
};

export function useUserHooks() {
  return useQuery({ queryKey: ["hooks"], queryFn: () => api<{ hooks: HookRow[] }>("/hooks"), staleTime: 60_000 });
}

/** Curated memory hooks for one fact, plus the user's own (editable). */
export function HookPanel({ country, fact, prompt }: { country: Country; fact: Fact; prompt?: boolean }) {
  const qc = useQueryClient();
  const { data } = useUserHooks();
  const mine = data?.hooks.find((h) => h.entity_id === country.id && h.fact === fact)?.text ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const save = useMutation({
    mutationFn: (text: string) => api("/hooks", { method: "PUT", json: { entityId: country.id, fact, text } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["hooks"] }); setEditing(false); },
  });
  const curated = country.hooks[fact] ?? [];

  return (
    <div className="space-y-2">
      {curated.map((h, i) => (
        <div key={i} className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
          <span className="mr-1.5 text-[11px] font-bold tracking-wide text-amber-700 uppercase dark:text-amber-400">{KIND_LABEL[h.kind] ?? h.kind}</span>
          {h.text}
        </div>
      ))}
      {mine && !editing && (
        <div className="rounded-lg bg-cyan-50 px-3 py-2 text-sm text-cyan-950 dark:bg-cyan-950/40 dark:text-cyan-100">
          <span className="mr-1.5 text-[11px] font-bold tracking-wide text-cyan-700 uppercase dark:text-cyan-400">Your hook</span>
          {mine}
          <button className="ml-2 text-xs text-cyan-700 underline dark:text-cyan-400" onClick={() => { setDraft(mine); setEditing(true); }}>edit</button>
        </div>
      )}
      {editing ? (
        <div className="space-y-2">
          <textarea
            autoFocus
            className="input min-h-20 text-sm"
            placeholder="Anything vivid works: a picture, a pun, a story. Hooks you invent stick better than ones you're given."
            value={draft}
            maxLength={500}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <div className="flex gap-2">
            <button className="btn btn-primary py-1.5" disabled={save.isPending} onClick={() => save.mutate(draft)}>Save hook</button>
            <button className="btn btn-ghost py-1.5" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        !mine && (
          <button
            className={`text-sm font-medium text-cyan-700 hover:underline dark:text-cyan-400 ${prompt ? "rounded-lg border border-dashed border-cyan-400 px-3 py-2 w-full text-left" : ""}`}
            onClick={() => { setDraft(""); setEditing(true); }}
          >
            {prompt ? "✎ You keep missing this one. Write your own memory hook" : "✎ Write your own memory hook"}
          </button>
        )
      )}
    </div>
  );
}
