import { HIGH_WEEKLY_DIRECT_SETS, LOW_WEEKLY_SETS } from "@/lib/programming/rules";
import { formatNumber, plural, pluralWord } from "@/lib/utils/format";

/**
 * Today's "Séries por músculo" and the weekly e-mail: last week's working
 * sets per muscle, judged against the program the week was trained under
 * (docs/PROGRAMMING_RULES.md §1, "Weekly review against the plan"). Pure:
 * lib/data/dashboard getLastWeekReview loads the done and planned sets.
 *
 * The set table is the week's prescription only where nothing in the week's
 * text cuts it: a GD block from its week 3 on (weeks 1–2 cut sets in the note
 * only), or a program with no weekly guidance at all (a user-built plan). Any
 * other program, and one that rotates its days (A/B at 3×: a real week is ABA
 * or BAB, not the average), only gets the "nenhuma série" flag. A program with
 * more days than weekly workouts (4 days at 3×) spreads them over more than a
 * week, so a week can't be judged against it at all.
 */

/** A muscle is under the plan when it misses at least this share of its planned sets… */
export const UNDER_PLAN_SHARE = 0.2;
/** …and at least this many sets (one skipped set is not a gap). */
export const UNDER_PLAN_MIN_SETS = 2;
/** GD blocks prescribe their full set table from this program week on (weeks 1–2 are intro weeks). */
export const GD_FULL_VOLUME_FROM_WEEK = 3;

/** A muscle's done working sets last week: `sets` fractional, `direct` as a prime mover. */
export interface DoneMuscle {
  id: string;
  name: string;
  sets: number;
  direct: number;
}

/** A muscle's planned weekly sets (rules.ts plannedWeeklySets). */
export interface PlannedMuscle {
  id: string;
  name: string;
  direct: number;
  fractional: number;
}

/** The program last week was trained under (getLastWeekReview's `plan`). */
export interface ReviewPlan {
  enrollmentId: string;
  /** Activated after last week's Monday: the week was short on purpose. */
  startedMidWeek: boolean;
  /** More weekly workouts than days (A/B at 3×): every day comes round, but a week is ABA or BAB, not the average. */
  rotates: boolean;
  /** Fewer weekly workouts than days (4 days at 3×): some days don't come round every week. */
  spreads: boolean;
  /** Forked from a GD series block. */
  gd: boolean;
  /** Carries weekly guidance (week notes that may cut sets). */
  hasGuidance: boolean;
  muscles: PlannedMuscle[];
}

/** Last week's streak row, as far as the review reads it. */
export interface ReviewWeek {
  enrollmentId: string | null;
  deload?: boolean;
  neutral?: boolean;
  guidanceWeek?: number | null;
}

/** "plan": compare with the planned sets; "zero-only": flag only a trained-by-plan muscle with no set; "none": no plan. */
export type PlanBasis = "plan" | "zero-only" | "none";

export type ReviewFlag = "zero" | "under" | "low" | "high" | null;

export interface ReviewMuscle {
  id: string;
  name: string;
  sets: number;
  direct: number;
  /** The week's planned fractional sets, rounded to half a set; null when not compared. */
  planned: number | null;
  flag: ReviewFlag;
}

export function planBasis(week: ReviewWeek | null, plan: ReviewPlan | null): PlanBasis {
  if (!week || !plan) return "none";
  // Another program's week, an entry week, a deload or test week, or a program started mid-week: no yardstick.
  if (week.enrollmentId !== plan.enrollmentId || week.neutral || week.deload || plan.startedMidWeek) return "none";
  // A muscle trained only on a day that didn't come round this week is no gap: no yardstick at all.
  if (plan.spreads) return "none";
  if (plan.rotates) return "zero-only";
  const gdFullWeek = plan.gd && week.guidanceWeek != null && week.guidanceWeek >= GD_FULL_VOLUME_FROM_WEEK;
  if (plan.hasGuidance && !gdFullWeek) return "zero-only";
  return "plan";
}

const half = (n: number) => Math.round(n * 2) / 2;
const RANK: Record<Exclude<ReviewFlag, null> | "none", number> = { zero: 0, under: 1, low: 2, high: 3, none: 4 };

/**
 * Every muscle to show, flagged ones first and none dropped. Without a plan:
 * the muscles that got a set. With one: also every muscle the program trains
 * directly, so a skipped muscle shows with no set; a muscle the program only
 * assists is listed only when it got a set, and is never flagged for the plan.
 */
export function reviewMuscles(done: DoneMuscle[], planned: PlannedMuscle[] | null, basis: PlanBasis): ReviewMuscle[] {
  const plan = basis === "none" ? new Map<string, PlannedMuscle>() : new Map((planned ?? []).map((p) => [p.id, p]));
  const doneById = new Map(done.map((d) => [d.id, d]));
  const ids = [...done.map((d) => d.id), ...[...plan.values()].filter((p) => p.direct > 0 && !doneById.has(p.id)).map((p) => p.id)];
  const rows = ids.map((id) => {
    const d = doneById.get(id);
    const p = plan.get(id);
    const sets = d?.sets ?? 0;
    const direct = d?.direct ?? 0;
    const plannedDirect = p?.direct ?? 0;
    const plannedSets = half(p?.fractional ?? 0);
    const missing = plannedSets - sets;
    const zero = basis !== "none" && plannedDirect > 0 && sets === 0;
    const under =
      basis === "plan" &&
      plannedDirect > 0 &&
      sets > 0 &&
      missing >= UNDER_PLAN_MIN_SETS &&
      missing >= UNDER_PLAN_SHARE * plannedSets;
    const low = sets > 0 && sets < LOW_WEEKLY_SETS && (direct > 0 || (basis !== "none" && plannedDirect > 0));
    const high = direct > HIGH_WEEKLY_DIRECT_SETS;
    const flag: ReviewFlag = zero ? "zero" : under ? "under" : low ? "low" : high ? "high" : null;
    return {
      row: {
        id,
        name: d?.name ?? p?.name ?? id,
        sets,
        direct,
        planned: basis === "plan" && plannedDirect > 0 ? plannedSets : null,
        flag,
      },
      share: plannedSets > 0 ? Math.max(0, missing) / plannedSets : 0,
    };
  });
  return rows
    .sort(
      (a, b) =>
        RANK[a.row.flag ?? "none"] - RANK[b.row.flag ?? "none"] ||
        b.share - a.share ||
        b.row.sets - a.row.sets ||
        a.row.name.localeCompare(b.row.name, "pt-BR"),
    )
    .map((r) => r.row);
}

/** The rows that fell short of the plan. */
export function reviewGaps(rows: ReviewMuscle[]): ReviewMuscle[] {
  return rows.filter((r) => r.flag === "zero" || r.flag === "under");
}

const SHOWN_GAPS = 3;

/**
 * The one line Today and the e-mail say the gaps in, or null without any. A
 * week short of workouts says that instead of listing every muscle the
 * missed days held (the workout count above it already shows it).
 */
export function gapLine(gaps: ReviewMuscle[], missedWorkouts: number): string | null {
  if (gaps.length === 0) return null;
  if (missedWorkouts > 0) {
    const missed = `${pluralWord(missedWorkouts, "faltou", "faltaram")} ${plural(missedWorkouts, "treino", "treinos")}`;
    return `Abaixo do plano: ${plural(gaps.length, "músculo", "músculos")} (${missed})`;
  }
  const items = gaps
    .slice(0, SHOWN_GAPS)
    .map((g) =>
      g.flag === "under" && g.planned != null
        ? `${g.name} ${formatNumber(g.sets, 1)} de ${formatNumber(g.planned, 1)}`
        : `${g.name} (nenhuma série)`,
    );
  const more = gaps.length > SHOWN_GAPS ? ` · mais ${gaps.length - SHOWN_GAPS}` : "";
  return `Abaixo do plano: ${items.join(" · ")}${more}`;
}
