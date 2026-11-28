import { DefaultScheduler } from "ts-fsrs";

type Scheduler = Awaited<ReturnType<typeof DefaultScheduler>>;
export type FsrsCard = Parameters<Scheduler["review"]>[0]["card"];

// Scheduler construction is async and pure, so cache one per retention setting per isolate.
const cache = new Map<number, Promise<Scheduler>>();
export function getScheduler(retention: number): Promise<Scheduler> {
  const r = Math.round(Math.min(0.97, Math.max(0.7, retention)) * 100) / 100;
  let s = cache.get(r);
  if (!s) {
    s = DefaultScheduler({ desiredRetention: r, enableFuzz: true, learningSteps: ["1m", "10m"], relearningSteps: ["10m"] });
    cache.set(r, s);
  }
  return s;
}

/** Cards are stored as JSON; ts-fsrs needs real Date objects back. */
export function reviveCard(json: unknown): FsrsCard {
  const c = (typeof json === "string" ? JSON.parse(json) : json) as Record<string, unknown>;
  return {
    ...c,
    dueAt: new Date(c.dueAt as string),
    lastReviewAt: c.lastReviewAt ? new Date(c.lastReviewAt as string) : null,
  } as FsrsCard;
}
