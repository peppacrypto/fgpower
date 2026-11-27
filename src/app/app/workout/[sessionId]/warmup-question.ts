import { formatKg } from "@/lib/utils/format";

/**
 * A first load this light against last time is probably a warm-up typed in a
 * working row ("40 kg? Último: 80 kg"). 0.6 inclusive covers the first ramp
 * set (40-50% in the usual ramps, 50-60% in the app's own); the 70-80% ramp
 * set can't be told from a bad day by load alone and is left to the row menu.
 */
export const WARMUP_ASK_AT = 0.6;

/**
 * Whether a typed load gets the warm-up question (and its "É aquecimento"
 * button). The same predicate decides both, so the button is never offered on
 * a back-off or drop set:
 * - `kg`: the TYPED load only (a grey suggestion accepted by ✓ is never asked);
 * - `referenceKg`: what the load is measured against: the row's own planned load
 *   when the app planned a load per row (a ramp's light first row, or a "volte
 *   para", is no warm-up), else the heaviest of last time's working sets (0: none);
 * - `otherWorkingDone`: another prescribed or extra row of the exercise is ✓'d today;
 * - bodyweight and timed exercises are never asked.
 * The caller still skips a row whose number was already confirmed ("Está certo").
 */
export function asksWarmup(q: {
  kg: number | null;
  referenceKg: number;
  otherWorkingDone: boolean;
  bodyweight: boolean;
  timed: boolean;
}): boolean {
  if (q.kg === null || !(q.kg > 0) || !(q.referenceKg > 0)) return false;
  if (q.otherWorkingDone || q.bodyweight || q.timed) return false;
  // The epsilon keeps "exactly 60%" inside despite float products (e.g. 0.6 × 72,5).
  return q.kg <= q.referenceKg * WARMUP_ASK_AT + 1e-9;
}

/** The question's text, worded like the load-typo guard's: "40 kg? Último: 80 kg" ("Sugerido" for a planned load). */
export function warmupQuestionText(kg: number, referenceKg: number, label = "Último"): string {
  return `${formatKg(kg)}? ${label}: ${formatKg(referenceKg)}`;
}
