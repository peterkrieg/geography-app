import { api } from "./api";
import type { Rating } from "./grading";

/**
 * Reviews are queued in localStorage and sent in order, so a flaky connection never loses
 * one. Each review has a client id; the server ignores ids it has already applied.
 */
export interface PendingReview { id: string; key: string; rating: Rating; reviewedAt: number; durationMs: number; answer?: string; correct?: boolean }
export interface ReviewResult { key: string; dueAt: string; state: number }

const KEY = "geo.outbox.v1";
const load = (): PendingReview[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } };
const save = (q: PendingReview[]) => localStorage.setItem(KEY, JSON.stringify(q));

let flushing: Promise<ReviewResult[]> | null = null;

export function enqueue(r: PendingReview) { save([...load(), r]); }
export const pendingCount = () => load().length;

export function flush(): Promise<ReviewResult[]> {
  if (flushing) return flushing.then(() => flush());
  flushing = (async () => {
    const results: ReviewResult[] = [];
    try {
      for (;;) {
        const q = load();
        if (!q.length) break;
        const batch = q.slice(0, 50);
        const res = await api<{ cards: ReviewResult[] }>("/reviews", { method: "POST", json: { reviews: batch } });
        results.push(...res.cards);
        const sent = new Set(batch.map((b) => b.id));
        save(load().filter((r) => !sent.has(r.id)));
      }
    } catch {
      // offline or server error: keep the queue and try again later
    }
    return results;
  })().finally(() => { flushing = null; });
  return flushing;
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => void flush());
  setInterval(() => { if (load().length) void flush(); }, 30_000);
}
