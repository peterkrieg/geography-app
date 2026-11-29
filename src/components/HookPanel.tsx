import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type HookRow } from "../lib/api";
import type { Country, Fact } from "../shared/data-types";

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
        <p key={i} className="flex gap-2 text-sm text-slate-700 dark:text-slate-300">
          <span aria-hidden className="shrink-0">💡</span>
          <span>{h.text}</span>
        </p>
      ))}
      {mine && !editing && (
        <p className="flex gap-2 text-sm text-slate-700 dark:text-slate-300">
          <span aria-hidden className="shrink-0">✎</span>
          <span>
            {mine}
            <button className="ml-2 text-xs text-slate-500 underline hover:text-slate-700 dark:hover:text-slate-300" onClick={() => { setDraft(mine); setEditing(true); }}>edit</button>
          </span>
        </p>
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
            className={`text-sm text-slate-500 hover:text-slate-700 hover:underline dark:hover:text-slate-300 ${prompt ? "rounded-lg border border-dashed border-cyan-400 px-3 py-2 w-full text-left" : ""}`}
            onClick={() => { setDraft(""); setEditing(true); }}
          >
            {prompt ? "✎ You keep missing this one. Write your own memory hook" : "✎ Write your own memory hook"}
          </button>
        )
      )}
    </div>
  );
}
