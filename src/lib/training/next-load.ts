import { formatKg, formatNumber } from "@/lib/utils/format";
import {
  extendedRepCap,
  nextLoadDown,
  nextLoadUp,
  predictedRepsAt,
  repsNeededFor,
  type LoadGrid,
} from "./load-grid";
import {
  suggestProgression,
  type PerformedSet,
  type PrescribedSet,
  type ProgressionStrategy,
} from "./progression";

/**
 * The progression engine's verdict in the user's words: what to lift next
 * time for one exercise, and why. Used as the ghost value + chip in the set
 * table (from the last session) and as "Na próxima" in the summary (from the
 * session just finished). Never changes a load by itself — it only suggests.
 *
 * Loads move along the exercise's real grid (lib/training/load-grid): the
 * next dumbbell on the rack, one more plate of the stack. Where that jump is
 * too coarse for the rep range, it asks for more reps first, and where a load
 * proved too heavy for the range (loadVerdict), one step back (P18).
 *
 * A session done with different loads (a pyramid, a top set and back-offs, a
 * cut after a missed set) is judged load by load: the working load is the
 * heaviest one whose sets held the range, every row keeps its own load capped
 * at it (rowLoadsKg), and the way up is repeat and add reps → the working load
 * in every set → the next load. Such a session never earns an increase.
 */
export interface NextLoadAdvice {
  kind: "increase" | "hold" | "decrease";
  /** Load to aim for (the ghost value in the kg box). */
  loadKg: number;
  /** Reps to aim for in each set, when the advice is about reps. */
  targetReps: number | null;
  /** Mono chip: "↑ Suba para 62,5 kg" / "Mantenha 60 kg · busque 9 reps". */
  headline: string;
  /** Why, in one short line: "8 reps em todas as séries". */
  reason: string;
  /**
   * Per reference set, in order, the load to aim for: present on every verdict
   * about a session done with different loads (even when the entries end up
   * equal), absent when the session used one load and every row takes loadKg.
   */
  rowLoadsKg?: number[] | null;
}

export interface NextLoadInput {
  /** The program exercise's strategy; programs without one use double progression. */
  strategy: ProgressionStrategy | null | undefined;
  prescribed: PrescribedSet;
  /** Completed working sets (not extras, not warm-ups) of the reference session, in order. */
  sets: PerformedSet[];
  /** The loads this exercise can be done with (load-grid loadGridFor). */
  grid: LoadGrid;
  /**
   * How far the rep range may stretch before a coarse jump (load-grid
   * extendedRepCap — 30 for calves and lateral raises); from repMax when absent.
   */
  repCap?: number;
  /** A timed hold: its "reps" are seconds, so the advice is worded for seconds (set-plan's adviceInSeconds). */
  timed?: boolean;
  /** With no load to raise, the next and previous steps of the exercise's ladder, by name (see adviseBodyweight). */
  rungs?: ExerciseRungs | null;
}

/** The exercise's neighbours on its ladder (ExerciseRelation PROGRESSION / REGRESSION), by their pt-BR name. */
export interface ExerciseRungs {
  harder: string | null;
  easier: string | null;
}

/** Reps in reserve the sets were done at: what the user logged, else the target, else 2. */
function effortOf(sets: PerformedSet[], rirTarget: number | null): number {
  const logged = sets.filter((s) => s.rir != null);
  if (sets.length > 0 && logged.length === sets.length) {
    return logged.reduce((sum, s) => sum + (s.rir as number), 0) / logged.length;
  }
  return rirTarget ?? 2;
}

/** "+12,5%" — how big a jump is, relative to the load it starts from. */
function jumpText(from: number, to: number): string {
  return `+${formatNumber(((to - from) / from) * 100, 1)}%`;
}

/**
 * With the body as the only load, double progression runs over the exercise's
 * ladder: more reps inside the range, then the next, harder variation by name
 * once every set reaches the top of it (or sooner, when the sets stop far from
 * failure: light sets far from failure grow little). Most sets below the range
 * mean the variation is too hard: the easier one by name. The sets' reps stay
 * the number to beat, so `targetReps` is null when the advice is to change variation.
 */
function adviseBodyweight(input: NextLoadInput): NextLoadAdvice | null {
  if ((input.strategy ?? "DOUBLE") === "MANUAL") return null; // yoga, mobility: no progression to suggest
  const reps = input.sets.map((x) => x.reps ?? 0);
  if (!reps.some((r) => r > 0)) return null;
  const { repMin, repMax, rirTarget } = input.prescribed;
  const n = reps.length;
  const minReps = Math.min(...reps);
  const below = reps.filter((r) => r < repMin).length;
  const harder = input.rungs?.harder ?? null;
  const easier = input.rungs?.easier ?? null;
  // A hold has no RIR to read (A-055).
  const rirKnown = !input.timed && rirTarget != null && input.sets.every((x) => x.rir != null);
  const avgRir = rirKnown ? input.sets.reduce((sum, x) => sum + (x.rir as number), 0) / n : null;
  const rir = (v: number | null) => formatNumber(v ?? 0, 1);

  if (below * 2 > n) {
    if (easier) {
      return {
        kind: "decrease",
        loadKg: 0,
        targetReps: null,
        headline: `↓ Passe para ${easier}`,
        reason: `${below} de ${n} séries abaixo de ${repMin} reps: a variação mais fácil deixa você na faixa`,
      };
    }
    return {
      kind: "hold",
      loadKg: 0,
      targetReps: repMin,
      headline: `Busque ${repMin} reps`,
      reason: `${below} de ${n} séries abaixo de ${repMin} reps: vá devagar e complete a faixa`,
    };
  }
  if (below > 0) {
    return {
      kind: "hold",
      loadKg: 0,
      targetReps: repMin,
      headline: `Complete ${repMin} reps`,
      reason: `Alguma série ficou abaixo de ${repMin} reps`,
    };
  }
  if (minReps >= repMax) {
    if (rirKnown && input.sets.some((x) => (x.rir as number) < (rirTarget as number) - 0.5)) {
      return {
        kind: "hold",
        loadKg: 0,
        targetReps: repMax,
        headline: `Repita ${repMax} reps com RIR ${rir(rirTarget)}`,
        reason: `Fez ${repMax} reps em todas, mas com RIR ${rir(avgRir)} (alvo ${rir(rirTarget)})`,
      };
    }
    if (harder) {
      return {
        kind: "increase",
        loadKg: 0,
        targetReps: null,
        headline: `↑ Passe para ${harder}`,
        reason: `${repMax} reps em todas as séries`,
      };
    }
    const more = minReps + 1;
    return {
      kind: "hold",
      loadKg: 0,
      targetReps: more,
      headline: `Busque ${more} reps`,
      reason: "No topo da faixa: progrida nas reps ou desça mais devagar",
    };
  }
  if (harder && avgRir !== null && avgRir >= (rirTarget as number) + 3) {
    return {
      kind: "increase",
      loadKg: 0,
      targetReps: null,
      headline: `↑ Passe para ${harder}`,
      reason: `Sobrou RIR ${rir(avgRir)} (alvo ${rir(rirTarget)}): longe da falha, esta variação rende pouco`,
    };
  }
  return {
    kind: "hold",
    loadKg: 0,
    targetReps: Math.min(repMax, minReps + 1),
    headline: `Busque ${Math.min(repMax, minReps + 1)} reps`,
    reason: harder ? `Passe para ${harder} quando fizer ${repMax} reps em todas` : `Desça mais devagar quando fizer ${repMax} reps em todas`,
  };
}

/** How the sets done at one load sit against the range (loadVerdict). */
export interface LoadVerdict {
  /** Most of the sets below the range — needs two sets or more: one set alone is judged by `deep`. */
  majority: boolean;
  /** A set 2+ reps short with the mean under the range too (never for seconds). */
  deep: boolean;
  /** Too heavy for the range: one of the two above. */
  heavy: boolean;
  below: number;
  n: number;
  minReps: number;
  mean: number;
}

/**
 * Whether one load was too heavy for the range, from the reps of the sets done
 * with it (P18): most sets below the range, or one set 2+ reps short while the
 * load sits at the bottom of the range on average. A single set one rep short
 * is session noise (P19 level 0), not a reason to step back. A hold's seconds
 * only use the majority clause: a few seconds short is not a whole step.
 */
export function loadVerdict(reps: number[], repMin: number, timed: boolean): LoadVerdict {
  const n = reps.length;
  const below = reps.filter((r) => r < repMin).length;
  const minReps = n > 0 ? Math.min(...reps) : 0;
  const mean = n > 0 ? reps.reduce((sum, r) => sum + r, 0) / n : 0;
  const majority = n >= 2 && below * 2 > n;
  const deep = n > 0 && !timed && repMin - minReps >= 2 && mean < repMin;
  return { majority, deep, heavy: majority || deep, below, n, minReps, mean };
}

const EPS = 1e-6;

/**
 * The advice after a session with different loads. The working load W is the
 * heaviest load whose sets held the range (loadVerdict) — P18's "previous
 * load" when a heavier attempt missed, never a reward for a miss — and every
 * row keeps its own load, never above W: no row moves unless the headline says
 * so ("Use W em todas as séries", "Volte para W"). On a loaded grid a set
 * logged at 0 kg is left out and its row gets W; with the body's own weight,
 * 0 kg (no extra load) is a load like any other.
 */
function adviseUneven(input: NextLoadInput, strategy: ProgressionStrategy): NextLoadAdvice | null {
  const { repMin, repMax, rirTarget } = input.prescribed;
  const grid = input.grid;
  const timed = input.timed === true;
  const bodyweightGrid = grid.kind === "BODYWEIGHT";
  const kgOf = (x: PerformedSet) => x.weightKg ?? 0;
  const counted = input.sets.filter((x) => bodyweightGrid || kgOf(x) > 0);
  const loads = [...new Set(counted.map(kgOf))].sort((a, b) => a - b);
  const at = (kg: number) => counted.filter((x) => Math.abs(kgOf(x) - kg) < EPS).map((x) => x.reps ?? 0);
  const top = loads[loads.length - 1];
  const lightest = loads[0];
  const minAll = Math.min(...counted.map((x) => x.reps ?? 0));
  const all = (kg: number) => input.sets.map(() => kg);
  const rir = (n: number | null | undefined) => formatNumber(n ?? 0, 1);
  // RIR-based progressions judge effort, not reps: every load counts as held.
  const clean = loads.filter((kg) => strategy === "RIR_BASED" || !loadVerdict(at(kg), repMin, timed).heavy);

  if (clean.length === 0) {
    // Nothing held, the lightest being no extra load at all: the ladder by name.
    if (bodyweightGrid && lightest <= 0) {
      const ladder = adviseBodyweight(input);
      return ladder ? { ...ladder, rowLoadsKg: all(0) } : null;
    }
    const down = nextLoadDown(grid, lightest);
    if (down !== null) {
      return {
        kind: "decrease",
        loadKg: down,
        targetReps: repMin,
        headline: `↓ Volte para ${formatKg(down)} · busque ${repMin} reps`,
        reason: `Nenhuma carga ficou em ${repMin}+ reps: um degrau abaixo da mais leve em todas as séries`,
        rowLoadsKg: all(down),
      };
    }
    return {
      kind: "hold",
      loadKg: lightest,
      targetReps: repMin,
      headline: `Use ${formatKg(lightest)} em todas as séries`,
      reason: `Nenhuma carga ficou em ${repMin}+ reps: fique na mais leve e complete a faixa`,
      rowLoadsKg: all(lightest),
    };
  }

  const w = clean[clean.length - 1];
  const rows = input.sets.map((x) => (!bodyweightGrid && kgOf(x) <= 0 ? w : Math.min(kgOf(x), w)));
  const step = Math.min(repMax, Math.max(repMin, minAll + 1));
  const repeat = (targetReps: number | null, headline: string, reason: string): NextLoadAdvice => ({
    kind: "hold",
    loadKg: w,
    targetReps,
    headline,
    reason,
    rowLoadsKg: rows,
  });
  const evenOut = (reason: string): NextLoadAdvice => ({
    kind: "hold",
    loadKg: w,
    targetReps: repMin,
    headline: `Use ${formatKg(w)} em todas as séries`,
    reason,
    rowLoadsKg: all(w),
  });

  if (top > w + EPS) {
    // A heavier load was too heavy: back to the heaviest one that held, more reps there first.
    const t = strategy === "LINEAR_LOAD" ? repMin : Math.min(repMax, Math.max(repMin, Math.min(...at(w)) + 1));
    return {
      kind: "decrease",
      loadKg: w,
      targetReps: t,
      headline: w > 0 ? `↓ Volte para ${formatKg(w)} · busque ${t} reps` : `↓ Sem carga extra · busque ${t} reps`,
      reason:
        w > 0
          ? `Com ${formatKg(top)} ficou abaixo de ${repMin} reps: ${formatKg(w)} e mais reps antes de subir de novo`
          : `Com ${formatKg(top)} ficou abaixo de ${repMin} reps: sem carga extra e mais reps antes de voltar a ela`,
      rowLoadsKg: rows,
    };
  }
  if (strategy === "RIR_BASED" && rirTarget != null) {
    const avgRir = counted.reduce((sum, x) => sum + (x.rir ?? 0), 0) / counted.length;
    const d = avgRir - rirTarget;
    if (d >= 1) return evenOut(`Sobrou RIR ${rir(avgRir)} (alvo ${rir(rirTarget)}): iguale as cargas antes de subir`);
    if (d <= -1) return repeat(null, "Repita as cargas", `RIR ${rir(avgRir)}, abaixo do alvo ${rir(rirTarget)}`);
    return repeat(
      step,
      `Repita as cargas · busque ${step} reps`,
      `Suba a carga quando sobrar RIR ${rir(rirTarget + 1)}+ em média (alvo ${rir(rirTarget)})`,
    );
  }
  if (minAll < repMin) {
    return repeat(repMin, `Repita as cargas · complete ${repMin} reps`, `Alguma série ficou abaixo de ${repMin} reps`);
  }
  const evenReason = `Suba quando fizer ${repMax} reps em todas as séries com ${formatKg(w)}`;
  if (strategy === "LINEAR_LOAD") return evenOut(evenReason);
  if (minAll >= repMax) {
    // Same RIR gate as progression's at-ceiling check: too close to failure, repeat first.
    const tooHard = rirTarget != null && counted.some((x) => x.rir != null && x.rir < rirTarget - 0.5);
    if (tooHard) {
      const logged = counted.filter((x) => x.rir != null);
      const avgRir = logged.reduce((sum, x) => sum + (x.rir as number), 0) / logged.length;
      return repeat(
        repMax,
        `Repita as cargas · ${repMax} reps com RIR ${rir(rirTarget)}`,
        `Fez ${repMax} reps em todas, mas com RIR ${rir(avgRir)} (alvo ${rir(rirTarget)}) — suba quando sobrarem mais reps`,
      );
    }
    return evenOut(evenReason);
  }
  return repeat(step, `Repita as cargas · busque ${step} reps`, `Quando fizer ${repMax} reps em todas, use ${formatKg(w)} em todas as séries`);
}

export function adviseNextLoad(input: NextLoadInput): NextLoadAdvice | null {
  const strategy = input.strategy ?? "DOUBLE";
  const loads = input.sets.map((x) => x.weightKg ?? 0);
  const top = Math.max(0, ...loads);
  // No load logged: a bodyweight exercise moves along its ladder; anything else has nothing usable.
  if (top <= 0) return input.grid.kind === "BODYWEIGHT" ? adviseBodyweight(input) : null;
  const grid = input.grid;
  const next = nextLoadUp(grid, top);
  const s = suggestProgression(strategy, input.prescribed, input.sets, next !== null ? next - top : 0);
  const minReps = Math.min(...input.sets.map((x) => x.reps ?? 0));
  const { repMin, repMax, rirTarget } = input.prescribed;
  const rir = (n: number | undefined) => formatNumber(n ?? 0, 1);
  // Only mention RIR when the user actually logged it on every set.
  const rirLogged = input.sets.length > 0 && input.sets.every((x) => x.rir != null);
  const effort = effortOf(input.sets, rirTarget);
  const cap = input.repCap ?? extendedRepCap(repMax);
  // Seconds don't follow the reps↔load curve: a timed hold just moves along the grid.
  // Nor does extra load on the body's own weight: 2,5 kg on a dip belt is a few % of
  // what is lifted, not the +25% the belt's 10 kg would make it look like.
  const coarseRule = strategy === "DOUBLE" && !input.timed && grid.kind !== "BODYWEIGHT";

  /**
   * The reps at `top` that make the next load fit the range (P18): the top
   * of the range when the jump is small enough, more when it is coarse (8 →
   * 9 kg on a lateral raise), never past `cap`. Null without a next load.
   */
  const unlockReps = (): number | null => {
    if (next === null) return null;
    if (!coarseRule) return repMax;
    return Math.max(repMax, Math.min(cap, repsNeededFor(next, top, repMin, effort)));
  };

  switch (s.reasonKey) {
    case "at-rep-range-ceiling-with-target-rir":
    case "rir-higher-than-target-add-load":
    case "linear-hit-prescription": {
      if (next === null) {
        // Bands, cardio, rollers: there is no heavier one to go to — more reps instead.
        const more = Math.min(cap, Math.max(repMax, minReps) + 1);
        return {
          kind: "hold",
          loadKg: top,
          targetReps: more,
          headline: `Mantenha ${formatKg(top)} · busque ${more} reps`,
          reason: "Sem um próximo peso neste equipamento: progrida nas reps",
        };
      }
      if (coarseRule && s.reasonKey === "at-rep-range-ceiling-with-target-rir") {
        const expected = predictedRepsAt(next, top, minReps, effort);
        if (expected < repMin - 0.5) {
          // The next load there is would drop the sets below the range (P18):
          // stretch the range here first — as far as it takes, or up to `cap`.
          const needed = repsNeededFor(next, top, repMin, effort);
          const aim = Math.min(needed, cap);
          if (minReps < aim) {
            return {
              kind: "hold",
              loadKg: top,
              targetReps: aim,
              headline: `Mantenha ${formatKg(top)} · busque ${aim} reps`,
              reason:
                needed <= cap
                  ? `O próximo peso, ${formatKg(next)}, é um salto de ${jumpText(top, next)}: com ${aim} reps aqui você chega a ${repMin}+ lá`
                  : `O próximo peso, ${formatKg(next)}, é um salto de ${jumpText(top, next)}: estenda a faixa até ${aim} reps antes de subir`,
            };
          }
          // Stretched as far as it goes: the jump is the only way up. Say how to back off.
          return {
            kind: "increase",
            loadKg: next,
            targetReps: repMin,
            headline: `↑ Suba para ${formatKg(next)}`,
            reason: `Salto grande (${jumpText(top, next)}): se as reps caírem abaixo de ${repMin}, volte para ${formatKg(top)}`,
          };
        }
      }
      return {
        kind: "increase",
        loadKg: next,
        targetReps: repMin,
        headline: `↑ Suba para ${formatKg(next)}`,
        reason:
          s.reasonKey === "rir-higher-than-target-add-load"
            ? `Sobrou RIR ${rir(s.reasonData?.avgRir)} (alvo ${rir(s.reasonData?.targetRir)})`
            : s.reasonKey === "linear-hit-prescription"
              ? `${repMin}+ reps em todas as séries`
              : `${repMax} reps em todas as séries${rirTarget != null && rirLogged ? ` com RIR ≥ ${rir(rirTarget)}` : ""}`,
      };
    }
    case "within-rep-range-add-reps":
    case "rir-at-target-keep-load": {
      const target = Math.min(repMax, Math.max(repMin, minReps + 1));
      // RIR-based holds don't move the load on reps — they move it when the
      // average RIR rises a full point above target. Say that, not "faça N reps
      // em todas" (which the user may already be doing) (A-055).
      const targetRir = s.reasonData?.targetRir ?? rirTarget;
      // A timed hold has no RIR to read: tell it in seconds (held to the top of the range),
      // which adviceInSeconds turns into "Suba a carga quando segurar N s em todas" (A-055).
      const unlock = unlockReps();
      const rirReason =
        s.reasonKey === "rir-at-target-keep-load" && targetRir != null && !input.timed
          ? `Suba a carga quando sobrar RIR ${rir(targetRir + 1)}+ em média (alvo ${rir(targetRir)})`
          : unlock !== null && unlock > repMax && next !== null
            ? `Suba para ${formatKg(next)} quando fizer ${unlock} reps em todas (salto de ${jumpText(top, next)})`
            : `Suba a carga quando fizer ${repMax} reps em todas`;
      return {
        kind: "hold",
        loadKg: top,
        targetReps: target,
        headline: `Mantenha ${formatKg(top)} · busque ${target} reps`,
        reason: rirReason,
      };
    }
    case "incomplete-sets": {
      // One load here (different loads are uneven-loads). Too heavy for the range
      // (loadVerdict): one step back and reps first (P18), not "complete N reps" again.
      const v = loadVerdict(
        input.sets.map((x) => x.reps ?? 0),
        repMin,
        input.timed === true,
      );
      let down = v.heavy ? nextLoadDown(grid, top) : null;
      // One bad set never costs more than 10% (a 16 → 14 kg dumbbell is -12,5%).
      if (down !== null && !v.majority && (top - down) / top > 0.1) down = null;
      if (down !== null) {
        // Seconds and belt loads don't follow the reps↔load curve: they restart at the bottom.
        const aim = coarseRule
          ? Math.min(repMax, Math.max(repMin, Math.round(predictedRepsAt(down, top, v.mean, effort))))
          : repMin;
        return {
          kind: "decrease",
          loadKg: down,
          targetReps: aim,
          headline: `↓ Volte para ${formatKg(down)} · busque ${aim} reps`,
          reason: v.majority
            ? `${v.below} de ${v.n} séries abaixo de ${repMin} reps com ${formatKg(top)}: um degrau abaixo e mais reps antes de subir de novo`
            : `Uma série ficou em ${v.minReps} reps com ${formatKg(top)}, bem abaixo de ${repMin}: um degrau abaixo e mais reps antes de subir de novo`,
        };
      }
      return {
        kind: "hold",
        loadKg: top,
        targetReps: repMin,
        headline: `Mantenha ${formatKg(top)} · complete ${repMin} reps`,
        reason: `Alguma série ficou abaixo de ${repMin} reps`,
      };
    }
    case "linear-missed-prescription":
      return {
        kind: "hold",
        loadKg: top,
        targetReps: repMin,
        headline: `Mantenha ${formatKg(top)} · complete ${repMin} reps`,
        reason: `Alguma série ficou abaixo de ${repMin} reps`,
      };
    case "uneven-loads":
      return adviseUneven(input, strategy);
    case "at-ceiling-rir-below-target":
      return {
        kind: "hold",
        loadKg: top,
        targetReps: repMax,
        headline: `Mantenha ${formatKg(top)} · ${repMax} reps com RIR ${rir(s.reasonData?.targetRir)}`,
        reason: `Fez ${repMax} reps em todas, mas com RIR ${rir(s.reasonData?.avgRir)} (alvo ${rir(s.reasonData?.targetRir)}) — suba quando sobrarem mais reps`,
      };
    case "rir-lower-than-target-keep-load":
      return {
        kind: "hold",
        loadKg: top,
        targetReps: null,
        headline: `Mantenha ${formatKg(top)}`,
        reason: `RIR ${rir(s.reasonData?.avgRir)}, abaixo do alvo ${rir(s.reasonData?.targetRir)}`,
      };
    default:
      return null; // no history / manual
  }
}
