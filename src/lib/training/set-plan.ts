/**
 * Pure helpers for the workout set table: how a logged exercise's set rows
 * split into warm-ups / prescribed / extra, when an exercise counts as done,
 * which values to suggest in an empty row (warm-ups included), bodyweight
 * and timed exercises (and how their sets print), and pt-BR decimal input
 * parsing.
 * Shared by the execution client and the server actions; no I/O here.
 */

import { formatKg } from "@/lib/utils/format";
import { additiveGrid, isLoadable, nextLoadDown, snapLoadNearest, type LoadGrid } from "./load-grid";
import { adviseNextLoad, type ExerciseRungs, type NextLoadAdvice } from "./next-load";
import type { ProgressionStrategy } from "./progression";

export type SetKind = "WARMUP" | "PRESCRIBED" | "EXTRA";

export interface PlanSet {
  id: string;
  setNumber: number;
  setType: "WARMUP" | "WORKING" | "DROP" | "FAILURE";
  isExtra: boolean;
  isCompleted: boolean;
  weightKg: number | null;
  reps: number | null;
}

export interface PlannedRow<S extends PlanSet = PlanSet> {
  set: S;
  kind: SetKind;
  /** 1-based position within its kind (warm-up 1, série 1, extra 1…). */
  ordinal: number;
}

export function setKind(set: Pick<PlanSet, "setType" | "isExtra">): SetKind {
  if (set.setType === "WARMUP") return "WARMUP";
  return set.isExtra ? "EXTRA" : "PRESCRIBED";
}

/** Splits an exercise's sets into ordered warm-up / prescribed / extra rows. */
export function planRows<S extends PlanSet>(sets: S[]): {
  warmups: PlannedRow<S>[];
  prescribed: PlannedRow<S>[];
  extras: PlannedRow<S>[];
} {
  const sorted = [...sets].sort((a, b) => a.setNumber - b.setNumber);
  const out = { warmups: [] as PlannedRow<S>[], prescribed: [] as PlannedRow<S>[], extras: [] as PlannedRow<S>[] };
  for (const set of sorted) {
    const kind = setKind(set);
    const bucket = kind === "WARMUP" ? out.warmups : kind === "EXTRA" ? out.extras : out.prescribed;
    bucket.push({ set, kind, ordinal: bucket.length + 1 });
  }
  return out;
}

/**
 * An exercise is done when every prescribed set is completed (or it was
 * skipped). Warm-ups and extras never block it: an empty extra row must not
 * hide "Próximo exercício" / "Finalizar treino".
 */
export function isExerciseDone(sets: PlanSet[], wasSkipped = false): boolean {
  if (wasSkipped) return true;
  const { prescribed, extras } = planRows(sets);
  if (prescribed.length > 0) return prescribed.every((r) => r.set.isCompleted);
  return extras.length > 0 && extras.some((r) => r.set.isCompleted);
}

export interface SuggestedValues {
  weightKg: number | null;
  reps: number | null;
}

export interface PreviousSet {
  weightKg: number | null;
  reps: number | null;
  isExtra?: boolean;
}

/** What an exercise's empty rows can be suggested from. */
export interface SuggestContext {
  /** Last time's completed working sets, in order (extras flagged). */
  previous: PreviousSet[];
  /**
   * The progression verdict for today (lib/training/next-load): the load to
   * lift and, when the advice is about reps, the reps to aim for; `hold`
   * keeps the load (each set then aims for at least what it did last time).
   * After a session with different loads, `rowLoadsKg` is each prescribed
   * row's own load, in order (rows past its end take its last one).
   */
  target?: {
    kind: "increase" | "hold" | "decrease";
    loadKg: number;
    targetReps: number | null;
    rowLoadsKg?: number[] | null;
  } | null;
  /** Reps to aim for when nothing else says (no history): see firstTimeReps. */
  prescribedReps?: number | null;
  /**
   * A bodyweight exercise (isBodyweightEquipment): the load is extra load,
   * 0 kg unless the user adds some — so ✓ never waits for a kg.
   */
  bodyweight?: boolean;
}

/**
 * The grey hint shown in an empty row (and used when the user taps ✓ without
 * typing). Load carries over from the row above in *this* session — what the
 * user just lifted — then the progression's load for today, then last time's
 * matching set; reps come from the progression's target, then last time's
 * matching set (the number to beat), then the row above, then the
 * prescription — so on a first workout ✓ only needs the load. A bodyweight
 * exercise's load falls back to 0 kg (no extra load): ✓ needs nothing.
 * Holding a load, the target is a floor, not a cap: a set that did more reps
 * at that load last time aims for at least as many again (12,10,9 → 12,10,10),
 * never fewer than it managed.
 * With a per-row plan (target.rowLoadsKg, after a session with different
 * loads) each row shows its own planned load, and what the user just lifted
 * carries down only across rows that share a planned load: ticking row 1 of a
 * 60 | 65 | 70 pyramid at 60 leaves 65 and 70 below it. `above.ordinal` is
 * the prescribed row the load came from; without it the load always carries.
 * The reps floor then holds for every row the plan leaves at last time's load,
 * whatever the verdict (a "Volte para" leaves the lighter rows untouched).
 * Warm-ups are suggested separately (warmupSuggestions).
 */
export function suggestFor(
  kind: SetKind,
  ordinal: number,
  above: (SuggestedValues & { ordinal?: number }) | null,
  ctx: SuggestContext,
): SuggestedValues {
  if (kind === "WARMUP") return { weightKg: null, reps: null };
  const { previous } = ctx;
  const target = kind === "PRESCRIBED" ? (ctx.target ?? null) : null;
  const prevPrescribed = previous.filter((p) => !p.isExtra);
  const pool = kind === "EXTRA" ? previous : prevPrescribed;
  const last = pool.length > 0 ? pool[pool.length - 1] : null;
  const match = kind === "PRESCRIBED" ? (prevPrescribed[ordinal - 1] ?? last) : last;
  const plan = target?.rowLoadsKg?.length ? target.rowLoadsKg : null;
  const planned = (n: number) => (plan ? plan[Math.min(Math.max(1, n), plan.length) - 1] : target?.loadKg);
  const carry =
    above?.weightKg != null &&
    (plan === null || above.ordinal == null || Math.abs((planned(above.ordinal) ?? 0) - (planned(ordinal) ?? 0)) < 0.001);
  const weightKg =
    (carry ? (above?.weightKg ?? null) : null) ?? planned(ordinal) ?? match?.weightKg ?? (ctx.bodyweight ? 0 : null);
  let reps = target?.targetReps ?? match?.reps ?? above?.reps ?? ctx.prescribedReps ?? null;
  const sameLoadAsLastTime =
    weightKg !== null && match?.weightKg != null && Math.abs(match.weightKg - weightKg) < 0.001;
  if ((target?.kind === "hold" || plan !== null) && sameLoadAsLastTime && match?.reps != null) {
    reps = Math.max(reps ?? 0, match.reps);
  }
  return { weightKg, reps };
}

/**
 * The reps a first-timer aims for: the top of a hypertrophy range (a light,
 * safe first load — "8–12" → 12), the bottom of a heavy one ("3–5" → 3,
 * whenever the range tops out at 6 or less). With the body's own weight
 * there is no load to pick light: the bottom of the range ("8–15" push-ups →
 * 8, a "20–45 s" plank → 20), so a ✓ on the empty box never logs 15 push-ups
 * a beginner didn't do — the record, the baseline and the next progression
 * start from what is reachable (L-bodyweight-first-target).
 */
export function firstTimeReps(repMin: number, repMax: number, opts: { bodyweight?: boolean } = {}): number | null {
  const top = Math.max(repMin, repMax);
  const bottom = Math.min(repMin, repMax);
  if (!(top > 0)) return null;
  if (opts.bodyweight) return Math.max(1, bottom);
  return top <= 6 ? Math.max(1, bottom) : top;
}

/**
 * An exercise done with the body's own weight (push-ups, pull-ups, plank…):
 * equipment category BODYWEIGHT, or NONE (no equipment at all). Its kg is
 * extra load — 0 unless the user adds a vest or a dumbbell.
 */
export function isBodyweightEquipment(category: string | null | undefined): boolean {
  return category === "BODYWEIGHT" || category === "NONE";
}

/**
 * An exercise that logs reps/seconds with no load to type in: bodyweight
 * equipment (isBodyweightEquipment), or any stretch/mobility drill
 * (ExerciseCategory STRETCHING — foam rolling included, whose equipment is a
 * roller, not "bodyweight"). Its kg box is optional extra load, so ✓ never
 * waits for a weight.
 */
export function isBodyweightExercise(exercise: {
  category?: string | null;
  equipment?: { category?: string | null } | null;
}): boolean {
  return exercise.category === "STRETCHING" || isBodyweightEquipment(exercise.equipment?.category);
}

/**
 * Holds whose "reps" are always seconds, whatever the program's note says.
 * Every surface that knows only the exercise (summary, exercise history)
 * relies on this list, so a hold the programs time belongs here, not only in
 * its notes (plate-pinch: "As repetições = segundos de sustentação por mão").
 */
const TIMED_HOLD_SLUGS = new Set([
  "plank",
  "side-bridge",
  "plate-pinch",
  // Home programs: timed on every row that uses them.
  "wall-lateral-press-hold",
  "step-back-burpee",
  "mountain-climbers",
  // Mobility / flexibility static holds (seconds, not reps) used by the mobility
  // programs. Listed here so slug-only surfaces (exercise history, progress, PR
  // list) also print "30 s" — the workout screen and dossier already know from
  // the program note, but those surfaces have only the slug.
  "adductor",
  "all-fours-quad-stretch",
  "ankle-on-the-knee",
  "anterior-tibialis-smr",
  "calf-stretch-elbows-against-wall",
  "calf-stretch-hands-against-wall",
  "calves-smr",
  "cat-stretch",
  "childs-pose",
  "chin-to-chest-stretch",
  "dancers-stretch",
  "elbows-back",
  "foot-smr",
  "groin-and-back-stretch",
  "hamstring-smr",
  "hamstring-stretch",
  "hug-knees-to-chest",
  "iliotibial-tract-smr",
  "knee-across-the-body",
  "kneeling-hip-flexor",
  "latissimus-dorsi-smr",
  "lower-back-smr",
  "middle-back-stretch",
  "on-your-side-quad-stretch",
  "one-arm-against-wall",
  "one-knee-to-chest",
  "overhead-stretch",
  "peroneals-smr",
  "piriformis-smr",
  "quadriceps-smr",
  "rhomboids-smr",
  "runners-stretch",
  "seated-calf-stretch",
  "seated-floor-hamstring-stretch",
  "side-lying-groin-stretch",
  "side-neck-stretch",
  "side-wrist-pull",
  "spinal-stretch",
  "standing-gastrocnemius-calf-stretch",
  "standing-hip-flexors",
  "standing-lateral-stretch",
  "standing-pelvic-tilt",
  "standing-soleus-and-achilles-stretch",
  "standing-toe-touches",
  "the-straddle",
  "tricep-side-stretch",
  "triceps-stretch",
  "upper-back-leg-grab",
  "upper-back-stretch",
  "upward-stretch",
  "worlds-greatest-stretch",
  // Yoga asanas held for seconds (not reps), used by the yoga programs. Same
  // reason as the mobility holds above. `cat-cow` is intentionally absent — it
  // is the one dynamic yoga drill (breath cycles = real reps). `childs-pose` is
  // already listed above (shared with the mobility track).
  "mountain-pose",
  "downward-dog",
  "upward-dog",
  "cobra-pose",
  "standing-forward-fold",
  "halfway-lift",
  "low-lunge",
  "high-lunge",
  "chair-pose",
  "tree-pose",
  "warrior-1",
  "warrior-2",
  "warrior-3",
  "triangle-pose",
  "extended-side-angle",
  "half-moon-pose",
  "wide-legged-forward-fold",
  "pyramid-pose",
  "lizard-pose",
  "pigeon-pose",
  "seated-forward-fold",
  "head-to-knee-pose",
  "bound-angle-pose",
  "seated-spinal-twist",
  "bridge-pose",
  "camel-pose",
  "bow-pose",
  "locust-pose",
  "boat-pose",
  "sphinx-pose",
  "happy-baby",
  "reclined-spinal-twist",
  "legs-up-the-wall",
  "corpse-pose",
  "garland-pose",
  "eagle-pose",
  "dolphin-pose",
  "crow-pose",
  "thread-the-needle",
  // Calisthenics skill holds — isometrics scored in seconds (planche / lever /
  // handstand / L-sit / support / hollow / arch progressions).
  "tuck-l-sit",
  "l-sit",
  "planche-lean",
  "tuck-planche",
  "advanced-tuck-planche",
  "tuck-front-lever",
  "advanced-tuck-front-lever",
  "wall-handstand-hold",
  "freestanding-handstand-hold",
  "hollow-body-hold",
  "arch-body-hold",
  "parallel-bar-support-hold",
  "german-hang-hold",
]);

/**
 * Program notes that say the numbers are seconds: "Os números são (o tempo
 * em) segundos", "As repetições são / = / significam segundos", "as 'reps'
 * representam segundos", "SEGUNDOS de sustentação, não repetições". Loose
 * mentions of seconds ("3 s na descida", "metros (ou segundos)", "cada rep =
 * uma sustentação de ~10 s") don't count.
 */
const SECONDS_NOTE = [
  /\b(?:n[úu]meros|reps?|repeti[çc](?:ão|ões))['’”"]?\s+(?:s[ãa]o|=|significam|representam)\s+(?:o\s+tempo\s+em\s+)?segundos\b/i,
  /\bsegundos\b[^.]{0,40}\bn[ãa]o\s+repeti[çc]/i,
];

/**
 * An isometric hold whose prescribed "reps" are seconds (Prancha: "Os números
 * são o tempo em segundos"): the exercise is one of the known holds, or its
 * program note says so in so many words. Anything less clear stays reps.
 */
export function isTimedHold(exercise: { slug?: string | null; notes?: string | null }): boolean {
  if (exercise.slug && TIMED_HOLD_SLUGS.has(exercise.slug)) return true;
  const notes = exercise.notes ?? "";
  return notes !== "" && SECONDS_NOTE.some((re) => re.test(notes));
}

/**
 * Loaded carries whose "reps" are steps or metres walked, never repetitions
 * (farmers' walk, sled push, yoke/rickshaw carries, drags). Their load × "reps"
 * is not training volume — the kg-volume total and rep totals exclude them
 * (A-056), the same way timed holds are excluded. Slug-only surfaces rely on
 * this list; a program note that spells it out ("as reps são passos/metros") is
 * caught too.
 */
const LOADED_CARRY_SLUGS = new Set([
  "farmers-walk",
  "sled-push",
  "yoke-walk",
  "rickshaw-carry",
  "sled-drag-harness",
  "backward-drag",
  "forward-drag-with-press",
  "bear-crawl-sled-drags",
  "conans-wheel",
  "power-stairs",
]);
const DISTANCE_NOTE = [
  /\b(?:n[úu]meros|reps?|repeti[çc](?:ão|ões))['’”"]?\s+(?:s[ãa]o|=|significam|representam)\s+(?:os?\s+|o\s+n[úu]mero\s+de\s+)?(?:passos|metros|m\b)/i,
  /\breps?\s*=\s*(?:passos|metros|m\b)/i,
];

/**
 * A loaded carry (isLoadedCarry): one of the known carry slugs, or a program
 * note saying the numbers are steps/metres. Its load × "reps" is excluded from
 * kg-volume and rep totals (A-056).
 */
export function isLoadedCarry(exercise: { slug?: string | null; notes?: string | null }): boolean {
  if (exercise.slug && LOADED_CARRY_SLUGS.has(exercise.slug)) return true;
  const notes = exercise.notes ?? "";
  return notes !== "" && DISTANCE_NOTE.some((re) => re.test(notes));
}

/** The default prescription range of a timed hold: 20–45 s (the plank/mobility norm). */
export const DEFAULT_HOLD_SECONDS_RANGE = { repMin: 20, repMax: 45 } as const;
/** The default prescription range of a rep exercise: 8–12 (ADDED_EXERCISE_DEFAULTS). */
export const DEFAULT_REP_RANGE = { repMin: 8, repMax: 12 } as const;

/**
 * The default prescription range for an exercise in the unit it logs in: a
 * timed hold (isTimedHold) is prescribed in seconds, everything else in reps.
 * Used when a swap crosses the reps↔seconds line so the swapped-OUT exercise's
 * range isn't carried onto the new one — an 8–12 rep range read as an 8–12 s
 * plank, or a 20–45 s hold read as 20–45 reps (A-058).
 */
export function defaultRange(timed: boolean): { repMin: number; repMax: number } {
  return timed ? { ...DEFAULT_HOLD_SECONDS_RANGE } : { ...DEFAULT_REP_RANGE };
}

const NBSP = " ";

/**
 * A logged set as the app prints it: "60 kg × 10". A set without load (a
 * bodyweight set: 0 kg) drops it — "× 12" — and a timed hold's reps are
 * seconds: "45 s", "10 kg × 45 s".
 */
export function formatSet(
  weightKg: number | null | undefined,
  reps: number | null | undefined,
  opts: { timed?: boolean } = {},
): string {
  const amount = reps == null ? "—" : opts.timed ? `${reps}${NBSP}s` : String(reps);
  if (weightKg === 0) return opts.timed ? amount : `×${NBSP}${amount}`;
  return `${formatKg(weightKg)} × ${amount}`;
}

/** Share of the first working load × reps for each warm-up, by how many the program asks for. */
const WARMUP_RAMPS: Record<number, [number, number][]> = {
  1: [[0.6, 5]],
  2: [
    [0.5, 8],
    [0.7, 4],
  ],
  3: [
    [0.4, 8],
    [0.6, 5],
    [0.8, 3],
  ],
};

/**
 * Warm-up loads ramping up to the first working set (~50% × 8, ~70% × 4 for
 * two warm-ups), each on the nearest load the equipment has (a real
 * dumbbell, a whole number of plates — lib/training/load-grid). Nothing
 * without a known working load, and no row that would round to nothing or to
 * the working load itself.
 */
export function warmupSuggestions(count: number, workingLoadKg: number | null, grid: LoadGrid): SuggestedValues[] {
  const n = Math.max(0, Math.floor(count));
  // A kind never loaded in kg still gets round numbers if a load was typed.
  const g = isLoadable(grid) ? grid : additiveGrid(2.5);
  const ramp =
    WARMUP_RAMPS[n] ??
    Array.from({ length: n }, (_, i): [number, number] => [0.4 + (0.4 * i) / Math.max(1, n - 1), Math.round(8 - (5 * i) / Math.max(1, n - 1))]);
  return ramp.map(([share, reps]) => {
    if (workingLoadKg === null || !(workingLoadKg > 0)) return { weightKg: null, reps: null };
    const kg = snapLoadNearest(g, workingLoadKg * share);
    return kg !== null && kg > 0 && kg < workingLoadKg ? { weightKg: kg, reps } : { weightKg: null, reps: null };
  });
}

/** Last time's performance of an exercise, as the progression advice reads it. */
export interface LastTimeSets {
  /** Completed working sets, in order; extras are flagged and don't count toward the prescription. */
  sets: { weightKg: number | null; reps: number | null; rir: number | null; isExtra: boolean }[];
  /** How many working sets that session prescribed. */
  prescribedSets: number;
}

/**
 * What to lift today, judged from last time's prescribed sets against today's
 * prescription (lib/training/next-load). A load increase needs the whole
 * prescription done: after 1 of 3 sets at the top of the range it holds the
 * load and asks for all the sets first. After different loads the advice
 * carries each row's load (rowLoadsKg), deload and ease-back included.
 */
export function adviceFromLastTime(input: {
  strategy: ProgressionStrategy | null;
  prescribed: { repMin: number; repMax: number; rirTarget: number | null };
  lastTime: LastTimeSets | null;
  /** The loads this exercise can be done with (load-grid loadGridFor). */
  grid: LoadGrid;
  /** How far the rep range may stretch before a coarse jump (load-grid extendedRepCap). */
  repCap?: number;
  /** A hold (isTimedHold): the advice speaks in seconds (adviceInSeconds). */
  timed?: boolean;
  /** A bodyweight exercise's neighbours on its ladder, by name. */
  rungs?: ExerciseRungs | null;
  /**
   * Today's workout is a deload — planned or applied (W-128). Light on purpose:
   * hold the last (pre-deload) loads, never prescribe more (A-005). The raised
   * RIR comes from the week itself (week-guidance weekRirTarget).
   */
  deload?: boolean;
  /**
   * First session back after a long layoff (A-006; dashboard
   * WELCOME_BACK_AFTER_DAYS). Ease in at ~90% of the last load, never more; the
   * +1 RIR is shown on the screen, not encoded here.
   */
  easeBack?: boolean;
}): NextLoadAdvice | null {
  const sets = (input.lastTime?.sets ?? [])
    .filter((s) => !s.isExtra)
    .map(({ weightKg, reps, rir }) => ({ weightKg, reps, rir }));
  if (sets.length === 0) return null;
  // A deload or a return from a break never prescribes an increase — the one rule
  // behind both (A-005, A-006). With no load to move (bodyweight) the same rule
  // keeps the variation and stops earlier.
  const topLoad = Math.max(0, ...sets.map((s) => s.weightKg ?? 0));
  if ((input.deload || input.easeBack) && topLoad <= 0 && input.grid.kind === "BODYWEIGHT" && input.strategy !== "MANUAL") {
    return input.deload
      ? {
          kind: "hold",
          loadKg: 0,
          targetReps: null,
          headline: "Semana leve · mesma variação",
          reason: "Deload: pare com 3+ reps na reserva, nada de trocar para uma mais difícil esta semana.",
        }
      : {
          kind: "hold",
          loadKg: 0,
          targetReps: null,
          headline: "Volta após pausa · mesma variação",
          reason: "Comece leve após a pausa: 1 rep a mais na reserva (RIR +1).",
        };
  }
  if ((input.deload || input.easeBack) && topLoad > 0) {
    // Different loads last time (a pyramid): each row keeps its own, never the
    // heaviest in every row — least of all in the week that must not prescribe more.
    // On loaded equipment a set logged at 0 kg (a blank load) is no row of its own: it takes the top load, as
    // adviseUneven gives such rows the working load. On the body's own weight, 0 is a real load (no belt).
    const loaded = input.grid.kind !== "BODYWEIGHT";
    const lastLoads = sets.map((s) => (loaded && !((s.weightKg ?? 0) > 0) ? topLoad : (s.weightKg ?? 0)));
    const uneven = lastLoads.some((kg) => Math.abs(kg - topLoad) > 1e-6);
    if (input.deload) {
      const held: NextLoadAdvice = uneven
        ? {
            kind: "hold",
            loadKg: topLoad,
            targetReps: null,
            headline: "Semana leve · mantenha as cargas",
            reason: "Deload: mesmas cargas, pare com 3+ reps na reserva — nada de subir esta semana.",
            rowLoadsKg: lastLoads,
          }
        : {
            kind: "hold",
            loadKg: topLoad,
            targetReps: null,
            headline: `Semana leve · mantenha ${formatKg(topLoad)}`,
            reason: "Deload: mesma carga, pare com 3+ reps na reserva — nada de subir esta semana.",
          };
      return input.timed ? adviceInSeconds(held) : held;
    }
    // ~90% on a load the equipment has (a 9 kg dumbbell after 10, 15 kg on a
    // 5 kg stack after 20): the nearest one, else one step down.
    const g = isLoadable(input.grid) ? input.grid : additiveGrid(2.5);
    const ease = (kg: number) => {
      if (!(kg > 0)) return 0;
      const near = snapLoadNearest(g, kg * 0.9);
      return near !== null && near > 0 && near < kg ? near : (nextLoadDown(g, kg) ?? kg);
    };
    const eased = ease(topLoad);
    const reason = "Comece leve após a pausa: ~90% da carga e 1 rep a mais na reserva (RIR +1).";
    const back: NextLoadAdvice = uneven
      ? {
          kind: "hold",
          loadKg: eased,
          targetReps: null,
          headline: "Volta após pausa · ~90% de cada carga",
          reason,
          rowLoadsKg: lastLoads.map(ease),
        }
      : { kind: "hold", loadKg: eased, targetReps: null, headline: `Volta após pausa · ${formatKg(eased)}`, reason };
    return input.timed ? adviceInSeconds(back) : back;
  }
  const advice = adviseNextLoad({
    strategy: input.strategy,
    prescribed: input.prescribed,
    sets,
    grid: input.grid,
    repCap: input.repCap,
    timed: input.timed,
    rungs: input.rungs,
  });
  const asked = input.lastTime?.prescribedSets ?? 0;
  // All the sets come first — before a load increase, and before the extra reps
  // that would earn a coarse jump (next-load stretching the range past its top).
  const earning = advice?.kind === "hold" && advice.targetReps != null && advice.targetReps > input.prescribed.repMax;
  if ((advice?.kind === "increase" || earning) && sets.length < asked) {
    const top = Math.max(...sets.map((s) => s.weightKg ?? 0));
    if (top <= 0) {
      return {
        kind: "hold",
        loadKg: 0,
        targetReps: null,
        headline: `Faça as ${asked} séries`,
        reason: `Na última vez: ${sets.length} de ${asked} séries. Mude de variação quando fizer todas`,
      };
    }
    return {
      kind: "hold",
      loadKg: top,
      targetReps: null,
      headline: `Mantenha ${formatKg(top)} · faça as ${asked} séries`,
      reason: `Na última vez: ${sets.length} de ${asked} séries. Suba a carga quando fizer todas`,
    };
  }
  return input.timed && advice ? adviceInSeconds(advice) : advice;
}

/**
 * A loaded hold's advice (plate-pinch with 10 kg) in seconds: next-load
 * words its targets as reps ("Mantenha 10 kg · busque 25 reps"), which on a
 * hold are the seconds held — "Mantenha 10 kg · segure 25 s", "Suba a carga
 * quando segurar 30 s em todas". A bodyweight hold reads the same way
 * ("Segure 35 s", "Passe para Prancha Lateral quando segurar 45 s em todas").
 */
export function adviceInSeconds<A extends Pick<NextLoadAdvice, "headline" | "reason">>(advice: A): A {
  const toSeconds = (text: string) =>
    text
      .replace(/\b(\d+\+?) reps\b/g, `$1${NBSP}s`)
      .replace(/\b(?:busque|complete) (\d+\+?\u00a0s)/g, "segure $1")
      .replace(/\b(?:Busque|Complete) (\d+\+?\u00a0s)/g, "Segure $1")
      .replace(/\bfizer (\d)/g, "segurar $1")
      .replace(/\bFez (\d)/g, "Segurou $1")
      .replace(/\bmais reps\b/g, "mais segundos");
  return { ...advice, headline: toSeconds(advice.headline), reason: toSeconds(advice.reason) };
}

/** The science page behind a progression strategy's advice ("por quê?"). */
export function progressionPrincipleSlug(strategy: ProgressionStrategy | null): string | null {
  switch (strategy ?? "DOUBLE") {
    case "DOUBLE":
    case "REPETITION":
      return "double-progression";
    case "LINEAR_LOAD":
      return "progressive-overload";
    case "RIR_BASED":
      return "rir";
    default:
      return null;
  }
}

/** Parses a load/reps box: accepts "42,5" and "42.5"; empty/invalid → null. */
export function parseDecimalInput(raw: string): number | null {
  const s = raw.trim().replace(/\s+/g, "").replace(",", ".");
  if (s === "" || !/^\d*\.?\d*$/.test(s) || s === ".") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Formats a stored number for a pt-BR input: 42.5 → "42,5", 40 → "40". */
export function formatDecimal(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "";
  return String(Math.round(n * 100) / 100).replace(".", ",");
}
