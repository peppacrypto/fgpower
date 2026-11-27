/**
 * Changing a set row's kind: a working row the user marks as a warm-up
 * ("Aquecimento"), and the undo. Pure, shared by the live workout's
 * setSetWarmup and the 24-hour edit (editFinishedWorkout); no I/O here.
 *
 * Every reader (records, last time, next-load advice, volume, weekly sets,
 * history, the feed card) already filters on setType, so writing WARMUP on
 * the row is the whole repair. The only extra work is keeping the prescribed
 * rows equal to the prescription: a marked row leaves its slot and a working
 * row takes it (an extra, else a new empty row while the workout is live).
 */

import type { PlanSet } from "./set-plan";

/** Program warm-ups are numbered 1..warmupSets at session start, clamped the same way (workouts.ts). */
function programWarmupCount(warmupSets: number): number {
  return Math.min(Math.max(0, warmupSets), 20);
}

/**
 * A warm-up row the user marked, as opposed to one of the program's ramp
 * rows: program warm-ups are always the first setNumbers of the exercise, so
 * a WARMUP row numbered above them was a working row before. Only these can
 * be counted again.
 */
export function isMarkedWarmup(set: Pick<PlanSet, "setType" | "setNumber">, warmupSets: number): boolean {
  return set.setType === "WARMUP" && set.setNumber > programWarmupCount(warmupSets);
}

/** Most rows an exercise may hold (same cap as addExtraSet). */
const MAX_ROWS = 60;

export interface KindUpdate {
  id: string;
  setType?: "WARMUP" | "WORKING";
  isExtra?: boolean;
}

export interface KindChange {
  /** The row is not one of the exercise's, or (undo) it is a program warm-up. */
  invalid?: true;
  /** False when the row already has the asked kind: a replay changes nothing. */
  changed: boolean;
  updates: KindUpdate[];
  /** setNumber of a new empty WORKING, non-extra row to create, or null. */
  createSetNumber: number | null;
  /** An untouched replacement row to delete, or null. */
  removeId: string | null;
}

const hasData = (s: PlanSet) => s.isCompleted || s.weightKg !== null || s.reps !== null;
const isPrescribed = (s: PlanSet) => s.setType !== "WARMUP" && !s.isExtra;

const nothing = (): KindChange => ({ changed: false, updates: [], createSetNumber: null, removeId: null });
const invalid = (): KindChange => ({ invalid: true, ...nothing() });

/**
 * What marking (`warmup` true) or unmarking one row of an exercise changes.
 * `sets` are all the exercise's rows. Delta only: it moves the one slot the
 * row vacates or takes back and never repairs other rows.
 *
 * Mark: the row becomes WARMUP and keeps isExtra (where it came from). If it
 * held a prescribed slot, the lowest-numbered extra with data takes it, else
 * the lowest-numbered empty extra, else — only with `fill` (a live workout)
 * and under the row cap — a new empty row is created after the last one.
 *
 * Unmark (marked rows only): the row becomes WORKING. If it takes back a
 * prescribed slot and the prescribed rows now exceed the prescription, the
 * highest-numbered other prescribed row without data is deleted (the untouched
 * replacement), unless it is in `keep` (values typed on the device but not
 * sent yet); otherwise the highest-numbered prescribed row, this one included,
 * becomes an extra.
 */
export function planKindChange(
  sets: readonly PlanSet[],
  log: { prescribedSets: number; warmupSets: number },
  setId: string,
  warmup: boolean,
  opts: { fill: boolean; keep?: ReadonlySet<string> },
): KindChange {
  const row = sets.find((s) => s.id === setId);
  if (!row) return invalid();
  const byNumber = [...sets].sort((a, b) => a.setNumber - b.setNumber);

  if (warmup) {
    if (row.setType === "WARMUP") return nothing();
    const out: KindChange = { changed: true, updates: [{ id: row.id, setType: "WARMUP" }], createSetNumber: null, removeId: null };
    if (row.isExtra) return out;
    const extras = byNumber.filter((s) => s.id !== row.id && s.setType !== "WARMUP" && s.isExtra);
    const promoted = extras.find(hasData) ?? extras[0];
    if (promoted) out.updates.push({ id: promoted.id, isExtra: false });
    else if (opts.fill && sets.length < MAX_ROWS) out.createSetNumber = Math.max(0, ...sets.map((s) => s.setNumber)) + 1;
    return out;
  }

  if (row.setType !== "WARMUP") return nothing();
  if (!isMarkedWarmup(row, log.warmupSets)) return invalid();
  const out: KindChange = { changed: true, updates: [], createSetNumber: null, removeId: null };
  const update: KindUpdate = { id: row.id, setType: "WORKING" };
  out.updates.push(update);
  if (row.isExtra) return out;

  const after = byNumber.map((s) => (s.id === row.id ? { ...s, setType: "WORKING" as const } : s));
  const prescribed = after.filter(isPrescribed);
  if (prescribed.length <= log.prescribedSets) return out;
  const replacement = [...prescribed].reverse().find((s) => s.id !== row.id && !hasData(s) && !opts.keep?.has(s.id));
  if (replacement) {
    out.removeId = replacement.id;
    return out;
  }
  const last = prescribed[prescribed.length - 1];
  if (last.id === row.id) update.isExtra = true;
  else out.updates.push({ id: last.id, isExtra: true });
  return out;
}
