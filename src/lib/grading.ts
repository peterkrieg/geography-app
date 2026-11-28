export type Rating = 1 | 2 | 3 | 4;
export const RATING_LABEL: Record<Rating, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };

export interface Outcome {
  correct: boolean;
  partial?: boolean; // e.g. got some of the languages
  nearMiss?: boolean; // typo accepted
  answer?: string;
  durationMs: number;
  /** Answer revealed without attempting: "unknown" = no idea, "reveal" = Anki-style self-grade */
  skipped?: "unknown" | "reveal";
}

/** Auto-grade: wrong → Again; partial or slow → Hard; otherwise Good. Easy is the user's call. */
export function suggestRating(o: Outcome, slowMs = 15_000): Rating {
  if (o.skipped === "unknown") return 1;
  if (o.skipped === "reveal") return 3; // like Anki's space bar; the learner picks the real grade
  if (!o.correct && !o.partial) return 1;
  if (o.partial || o.durationMs > slowMs) return 2;
  return 3;
}
