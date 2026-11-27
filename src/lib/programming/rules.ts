/**
 * Deterministic "smart program feedback" (spec §12). No AI/LLM involved —
 * every rule here is a plain, explainable heuristic over the program
 * structure. Thresholds are documented, with their evidentiary basis, in
 * docs/PROGRAMMING_RULES.md. These are heuristics, not prohibitions: the
 * UI always frames them as guidance a user can ignore.
 */

import { MUSCLE_GROUP_LABEL, type MuscleGroupTag } from "@/lib/constants/muscle-groups";
import { countsAsVolume } from "./exercise-facets";

export type { MuscleGroupTag };

/** pt-BR labels for movement-pattern ids, so the pt feedback never shows the
 * raw English slug (e.g. "horizontal push"). Lowercased for mid-sentence use. */
const MOVEMENT_PATTERN_PT: Record<string, string> = {
  squat: "agachamento",
  hinge: "dobradiça de quadril",
  lunge: "avanço",
  "horizontal-push": "empurrar horizontal",
  "vertical-push": "empurrar vertical",
  "horizontal-pull": "puxar horizontal",
  "vertical-pull": "puxar vertical",
  "hip-extension": "extensão de quadril",
  "knee-extension": "extensão de joelho",
  "knee-flexion": "flexão de joelho",
  "elbow-flexion": "flexão de cotovelo",
  "elbow-extension": "extensão de cotovelo",
  "shoulder-abduction": "abdução de ombro",
  "hip-abduction": "abdução de quadril",
  "shoulder-extension": "extensão de ombro",
  "plantar-flexion": "flexão plantar",
  "trunk-flexion": "flexão de tronco",
  "anti-extension": "anti-extensão",
  "anti-rotation": "anti-rotação",
  rotation: "rotação",
  carry: "carregada",
  olympic: "levantamento olímpico",
};

function movementPatternPt(pattern: string): string {
  return MOVEMENT_PATTERN_PT[pattern] ?? pattern.replace(/-/g, " ");
}

export interface ProgramRuleMuscle {
  id: string;
  nameEn: string;
  namePt: string;
}

export interface ProgramRuleExercise {
  exerciseId: string;
  nameEn: string;
  namePt: string;
  primaryMuscleGroups: MuscleGroupTag[];
  /** Muscle-level targets. When every exercise carries them, weekly volume is judged per muscle (rule 1). */
  primaryMuscles?: ProgramRuleMuscle[];
  secondaryMuscles?: ProgramRuleMuscle[];
  movementPattern: string | null;
  sets: number;
  /** Exercise.mechanics: only COMPOUND lower-body work counts toward a heavy leg day (rule 4). */
  mechanics?: "COMPOUND" | "ISOLATION" | null;
  /** Reps in reserve target: a light/technique day (RIR ≥ 3) is not a heavy leg day (rule 4). */
  rirTarget?: number | null;
  /** Exercise.category: stretches and cardio aren't training volume (exercise-facets countsAsVolume). */
  category?: string | null;
}

export interface ProgramRuleDay {
  dayIndex: number;
  nameEn: string;
  namePt: string;
  /** Planned weekday (0 = Sunday), UserProgramDay.weekday / layOutWeek. Rule 4 compares calendar days. */
  weekday?: number | null;
  exercises: ProgramRuleExercise[];
}

export interface ProgramFeedbackItem {
  code: string;
  severity: "info" | "notice";
  messageEn: string;
  messagePt: string;
}

// Thresholds — see docs/PROGRAMMING_RULES.md for the evidence behind these numbers.
/**
 * The weekly volume references (§1), shared with Today's "semana passada"
 * review (lib/data/dashboard): a muscle with direct work is low under this
 * many fractional sets (direct plus SECONDARY_SET_CREDIT per assisting set)…
 */
export const LOW_WEEKLY_SETS = 4;
/** …and high over this many direct sets (per coarse group, for callers without muscle data). */
export const HIGH_WEEKLY_DIRECT_SETS = 28;
/** Credit for a set in which the muscle is a synergist rather than the prime mover (fractional counting). */
export const SECONDARY_SET_CREDIT = 0.5;
const HIGH_SESSION_WORKING_SETS_THRESHOLD = 30;
const SIMILAR_MOVEMENT_MIN_COUNT = 3;
/** Compound lower-body working sets in one day that make it a "heavy leg" day. */
const HEAVY_LOWER_COMPOUND_SETS = 4;
/** RIR at or above this is technique/deload work — not heavy, however many sets. */
const LIGHT_DAY_MIN_RIR = 3;

const LOWER_BODY_GROUPS: MuscleGroupTag[] = ["LEGS", "GLUTES"];

const isRuleWeekday = (d: number | null | undefined): d is number =>
  d != null && Number.isInteger(d) && d >= 0 && d <= 6;

/** Two weekdays are back-to-back on the calendar (wrapping Sun↔Mon and Sat↔Sun). */
function adjacentWeekdays(a: number, b: number): boolean {
  const diff = Math.abs(a - b);
  return diff === 1 || diff === 6;
}

function weeklySetsByMuscleGroup(days: ProgramRuleDay[]): Map<MuscleGroupTag, number> {
  const totals = new Map<MuscleGroupTag, number>();
  for (const day of days) {
    for (const ex of day.exercises) {
      for (const group of ex.primaryMuscleGroups) {
        totals.set(group, (totals.get(group) ?? 0) + ex.sets);
      }
    }
  }
  return totals;
}

export interface MuscleVolume {
  muscle: ProgramRuleMuscle;
  direct: number;
  fractional: number;
}

function weeklySetsByMuscle(days: ProgramRuleDay[]): Map<string, MuscleVolume> {
  const totals = new Map<string, MuscleVolume>();
  const entry = (m: ProgramRuleMuscle) => {
    const existing = totals.get(m.id);
    if (existing) return existing;
    const created = { muscle: m, direct: 0, fractional: 0 };
    totals.set(m.id, created);
    return created;
  };
  for (const day of days) {
    for (const ex of day.exercises) {
      for (const m of ex.primaryMuscles ?? []) {
        const e = entry(m);
        e.direct += ex.sets;
        e.fractional += ex.sets;
      }
      for (const m of ex.secondaryMuscles ?? []) {
        if (ex.primaryMuscles?.some((p) => p.id === m.id)) continue;
        entry(m).fractional += ex.sets * SECONDARY_SET_CREDIT;
      }
    }
  }
  return totals;
}

/**
 * The program's planned weekly sets per muscle, counted as rule 1 judges them:
 * training work only (no stretches or cardio), direct sets where the muscle is
 * a prime mover plus SECONDARY_SET_CREDIT where it assists, scaled by how often
 * each day comes around in a week (sessionsPerWeek / days; unscaled without
 * it). Today's weekly review compares last week against these numbers.
 */
export function plannedWeeklySets(allDays: ProgramRuleDay[], sessionsPerWeek?: number): MuscleVolume[] {
  const days = allDays.map((d) => ({ ...d, exercises: d.exercises.filter((e) => countsAsVolume(e.category)) }));
  const perWeek = days.length > 0 && sessionsPerWeek ? Math.max(0, sessionsPerWeek) / days.length : 1;
  return [...weeklySetsByMuscle(days).values()].map(({ muscle, direct, fractional }) => ({
    muscle,
    direct: direct * perWeek,
    fractional: fractional * perWeek,
  }));
}

function formatSets(n: number, locale: "en" | "pt"): string {
  const rounded = Math.round(n * 2) / 2;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return locale === "pt" ? text.replace(".", ",") : text;
}

/** Compound lower-body working sets pushed hard enough to count (not a light/technique day). */
function heavyLowerBodySets(day: ProgramRuleDay): number {
  return day.exercises
    .filter(
      (e) =>
        e.mechanics === "COMPOUND" &&
        e.primaryMuscleGroups.some((g) => LOWER_BODY_GROUPS.includes(g)) &&
        (e.rirTarget == null || e.rirTarget < LIGHT_DAY_MIN_RIR),
    )
    .reduce((sum, e) => sum + e.sets, 0);
}

const GROUP_LABEL = MUSCLE_GROUP_LABEL;

export function analyzeProgram(
  allDays: ProgramRuleDay[],
  opts: { sessionsPerWeek?: number } = {},
): ProgramFeedbackItem[] {
  const feedback: ProgramFeedbackItem[] = [];
  // Every rule reads training work: a stretch or a cardio block counts as no
  // sets, no movement and no heavy leg day (exercise-facets countsAsVolume).
  const days = allDays.map((d) => ({ ...d, exercises: d.exercises.filter((e) => countsAsVolume(e.category)) }));
  // Weekly volume scales by how often each day comes around: a plan that
  // repeats its days within the week (A/B at 3×) or spreads them over two
  // weeks is counted per real weekly session, matching the builder's volume
  // strip (weekly-volume.ts). Legacy callers (no sessionsPerWeek) aren't scaled
  // (plannedWeeklySets).

  // 1. Weekly volume. With muscle-level data: per muscle — "high" on direct
  // sets, "low" on fractional sets (direct + half of the sets where the muscle
  // assists), so a muscle trained mostly through compounds is not called
  // under-trained and separate muscles are never summed into one group total.
  // Without it (legacy callers): per coarse muscle group, direct sets only.
  const hasMuscleData = days.every((d) => d.exercises.every((e) => Array.isArray(e.primaryMuscles)));
  if (hasMuscleData) {
    for (const { muscle, direct, fractional } of plannedWeeklySets(allDays, opts.sessionsPerWeek)) {
      if (direct > 0 && fractional < LOW_WEEKLY_SETS) {
        feedback.push({
          code: `low-volume-${muscle.id}`,
          severity: "notice",
          messageEn: `${muscle.nameEn} gets about ${formatSets(fractional, "en")} sets/week, counting direct sets plus half of the sets where it assists. That may be low if hypertrophy for this muscle is a priority.`,
          messagePt: `${muscle.namePt}: cerca de ${formatSets(fractional, "pt")} séries/semana, contando as séries diretas e metade das séries em que ele auxilia. Pode ser pouco se a hipertrofia desse músculo for prioridade.`,
        });
      }
      if (direct > HIGH_WEEKLY_DIRECT_SETS) {
        feedback.push({
          code: `high-volume-${muscle.id}`,
          severity: "notice",
          messageEn: `${muscle.nameEn} is programmed for about ${formatSets(direct, "en")} direct sets/week, which is on the high end and may be hard to recover from.`,
          messagePt: `${muscle.namePt}: cerca de ${formatSets(direct, "pt")} séries diretas/semana, um volume alto que pode ser difícil de recuperar.`,
        });
      }
    }
  }
  const weekly = hasMuscleData ? new Map<MuscleGroupTag, number>() : weeklySetsByMuscleGroup(days);
  for (const [group, sets] of weekly) {
    if (group === "FULL_BODY" || group === "NECK") continue;
    const label = GROUP_LABEL[group];
    if (sets > 0 && sets < LOW_WEEKLY_SETS) {
      feedback.push({
        code: `low-volume-${group.toLowerCase()}`,
        severity: "notice",
        messageEn: `${capitalize(label.en)} currently receives about ${sets} direct set${sets === 1 ? "" : "s"}/week. That may be low if hypertrophy for this muscle is a priority.`,
        messagePt: `O ${label.pt} está recebendo cerca de ${sets} série${sets === 1 ? "" : "s"} diretas/semana. Isso pode ser pouco se a hipertrofia desse músculo for prioridade.`,
      });
    }
    if (sets > HIGH_WEEKLY_DIRECT_SETS) {
      feedback.push({
        code: `high-volume-${group.toLowerCase()}`,
        severity: "notice",
        messageEn: `${capitalize(label.en)} is programmed for about ${sets} sets/week, which is on the high end and may be hard to recover from.`,
        messagePt: `O ${label.pt} está programado para cerca de ${sets} séries/semana, um volume alto que pode ser difícil de recuperar.`,
      });
    }
  }

  // 2. Total working sets per session.
  for (const day of days) {
    const totalSets = day.exercises.reduce((sum, e) => sum + e.sets, 0);
    if (totalSets > HIGH_SESSION_WORKING_SETS_THRESHOLD) {
      feedback.push({
        code: `high-session-volume-day-${day.dayIndex}`,
        severity: "notice",
        messageEn: `"${day.nameEn}" has ${totalSets} working sets, which may be difficult to recover from in one session.`,
        messagePt: `"${day.namePt}" tem ${totalSets} séries de trabalho, o que pode ser difícil de recuperar em uma única sessão.`,
      });
    }
  }

  // 3. Duplicate/very similar movement patterns within a single day.
  for (const day of days) {
    const byPattern = new Map<string, ProgramRuleExercise[]>();
    for (const ex of day.exercises) {
      if (!ex.movementPattern) continue;
      const list = byPattern.get(ex.movementPattern) ?? [];
      list.push(ex);
      byPattern.set(ex.movementPattern, list);
    }
    for (const [pattern, exs] of byPattern) {
      if (exs.length >= SIMILAR_MOVEMENT_MIN_COUNT) {
        feedback.push({
          code: `similar-movements-day-${day.dayIndex}-${pattern}`,
          severity: "info",
          messageEn: `"${day.nameEn}" includes ${exs.length} very similar ${pattern.replace(/-/g, " ")} movements (${exs.map((e) => e.nameEn).join(", ")}).`,
          messagePt: `"${day.namePt}" inclui ${exs.length} movimentos muito parecidos do tipo ${movementPatternPt(pattern)} (${exs.map((e) => e.namePt).join(", ")}).`,
        });
      }
    }
  }

  // 4. Heavy lower-body sessions on back-to-back calendar days. Only a day's
  // COMPOUND lower-body work at a working intensity counts (a light/technique
  // or deload day, RIR ≥ 3, is not "heavy"), and days are compared by their
  // planned weekday (UserProgramDay.weekday), wrapping Sun↔Mon. A plan with no
  // fixed weekdays (an A/B rotation, or a draft before activation) has no
  // calendar adjacency to judge, so the check is skipped for it.
  const heavyLegDays = days.filter(
    (d) => isRuleWeekday(d.weekday) && heavyLowerBodySets(d) >= HEAVY_LOWER_COMPOUND_SETS,
  );
  for (let i = 0; i < heavyLegDays.length; i++) {
    for (let j = i + 1; j < heavyLegDays.length; j++) {
      const a = heavyLegDays[i];
      const b = heavyLegDays[j];
      if (adjacentWeekdays(a.weekday as number, b.weekday as number)) {
        const [first, second] = a.dayIndex <= b.dayIndex ? [a, b] : [b, a];
        feedback.push({
          code: `consecutive-lower-body-${first.dayIndex}-${second.dayIndex}`,
          severity: "notice",
          messageEn: `Heavy lower-body sessions ("${first.nameEn}" and "${second.nameEn}") are scheduled on consecutive days.`,
          messagePt: `Sessões pesadas de perna ("${first.namePt}" e "${second.namePt}") estão programadas em dias consecutivos.`,
        });
      }
    }
  }

  // 5. No horizontal pull anywhere in the program.
  const hasHorizontalPull = days.some((d) => d.exercises.some((e) => e.movementPattern === "horizontal-pull"));
  const hasAnyPull = days.some((d) =>
    d.exercises.some((e) => e.movementPattern === "horizontal-pull" || e.movementPattern === "vertical-pull"),
  );
  if (!hasHorizontalPull && hasAnyPull) {
    feedback.push({
      code: "no-horizontal-pull",
      severity: "info",
      messageEn: "This program contains no horizontal pulling movement (e.g. a row).",
      messagePt: "Este programa não contém nenhum movimento de puxada horizontal (ex.: remada).",
    });
  }

  // 6. Pushing with no pulling at all. A program with horizontal/vertical
  // pushing but no pull (horizontal or vertical) leaves the back untrained —
  // the no-equipment home plans fall here until a band row / pulldown is added.
  const hasPush = days.some((d) =>
    d.exercises.some((e) => e.movementPattern === "horizontal-push" || e.movementPattern === "vertical-push"),
  );
  if (hasPush && !hasAnyPull) {
    feedback.push({
      code: "no-pull",
      severity: "info",
      messageEn: "This program has pushing movements but no pulling movement (e.g. a row or a pulldown), which leaves the back undertrained.",
      messagePt: "Este programa tem movimentos de empurrar mas nenhum de puxar (ex.: remada ou puxada), o que deixa as costas pouco treinadas.",
    });
  }

  return feedback;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
