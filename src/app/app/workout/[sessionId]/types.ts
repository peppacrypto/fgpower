import type { WorkoutFigureSize } from "./workout-figure";
import type { LoadGrid } from "@/lib/training/load-grid";

export interface ExecutionSetLog {
  id: string;
  setNumber: number;
  setType: "WARMUP" | "WORKING" | "DROP" | "FAILURE";
  /** Added by the user beyond the prescription. */
  isExtra: boolean;
  weightKg: number | null;
  reps: number | null;
  rir: number | null;
  isCompleted: boolean;
  notes: string | null;
}

export interface ExecutionExerciseLog {
  id: string;
  exerciseId: string;
  exerciseName: string;
  exerciseSlug: string;
  imageUrl: string | null;
  /** The exercise's own figure (its demonstration loop): shown on the screen, above the sets, animated or still. */
  demoUrl: string | null;
  /** The frame shown in the animation's place to someone who asks for less motion. */
  demoStillUrl: string | null;
  /** How tall the figure stands (workout-figure): large for a move with no equipment, else compact. */
  demoSize: WorkoutFigureSize;
  sortOrder: number;
  prescribedSets: number;
  warmupSets: number;
  repMin: number;
  repMax: number;
  rirTarget: number | null;
  restSeconds: number;
  wasSkipped: boolean;
  /** Swapped mid-workout ("Trocar", W-006): the name of the exercise the program asked for. */
  substitutedFromName: string | null;
  notes: string | null;
  persistentNote: string | null;
  sets: ExecutionSetLog[];
  /** Last time's completed working sets, in order (empty: never done before). */
  previousSets: { weightKg: number | null; reps: number | null; rir: number | null; isExtra: boolean }[];
  /** When that was, on the São Paulo calendar: { date: "16/09", ago: "há 9 dias" }. */
  lastTime: { date: string; ago: string } | null;
  /**
   * What to lift today, from last time's sets (lib/training/next-load via
   * adviceFromLastTime): the grey load/reps in the boxes and the chip under
   * "Último treino". Null without history or a load to judge.
   */
  advice: {
    kind: "increase" | "hold" | "decrease";
    loadKg: number;
    targetReps: number | null;
    headline: string;
    reason: string;
    /** After a session with different loads: each prescribed row's own load, in order (else every row takes loadKg). */
    rowLoadsKg?: number[] | null;
    /** "por quê?": the science page of the exercise's progression strategy. */
    whyHref: string | null;
  } | null;
  /** Progression rule of the program exercise (program's default, then double progression). */
  strategy: "DOUBLE" | "LINEAR_LOAD" | "REPETITION" | "RIR_BASED" | "MANUAL";
  /**
   * The loads this exercise can be done with (lib/training/load-grid): the
   * next dumbbell on the rack, one plate of the stack. Warm-ups snap to it.
   * Its `source` says whose step it is: the user's own for this exercise
   * ("Este aparelho sobe de…"), the program row's, or the gym's.
   */
  loadGrid: LoadGrid;
  /** The grid in the user's words (load-grid describeGrid): "sobe de 5 kg em 5 kg". */
  loadGridText: string;
  /** The user's own step for this exercise ("Este aparelho sobe de…", ExerciseLoadStep), else null. */
  loadStepKg: number | null;
  /**
   * What the exercise follows without that own step — the program row's step
   * or Settings → Minha academia — in words: what "Usar o padrão" goes back to.
   */
  defaultLoad: { text: string; source: "program" | "gym" };
  /**
   * The apparatus it can be done on, any one of them (lib/exercises/gear
   * exerciseGear), each with whether the user's gym lacks it
   * (Profile.missingGear). Empty: it needs nothing a gym could lack, or only
   * a catch-all no one can mark ("Outra máquina" — workout-gear gearOf).
   */
  gear: { id: string; namePt: string; missing: boolean }[];
  /**
   * The gym has none of that gear (gear blockingGear): the exercise says so
   * and its "Trocar" picks a stand-in for the plan, not only for today.
   */
  blocked: boolean;
  /**
   * A slot of the user's program — or the stand-in added after one that
   * already had sets: a stand-in picked for a missing machine can replace it
   * in the plan (applySwapToPlan). False for an exercise added to this workout.
   */
  inPlan: boolean;
  /**
   * Done with the body's own weight (set-plan isBodyweightEquipment): kg is
   * extra load, 0 by default, so ✓ needs only the reps.
   */
  bodyweight: boolean;
  /** A hold whose "reps" are seconds (set-plan isTimedHold): "45 s", never "× 45". */
  timed: boolean;
  /**
   * Its place in a superset / circuit (W-104, lib/programming/groups): the
   * members alternate one set each, with the member's own rest as the switch
   * and the last member's after each round (lib/training/superset-flow).
   * Null outside a group.
   */
  group: ExecutionGroup | null;
  /**
   * Replaced mid-workout by a stand-in added after it ("Adicionar como novo
   * exercício", W-006): out of its group's rotation, whatever its sets say.
   */
  replaced: boolean;
  /**
   * What a set must beat to be a record (pr-moment recordBars: each load's
   * most reps and the best-1RM set in other finished workouts). Empty: never
   * done before — a baseline, no PR moment.
   */
  recordBars: { weightKg: number; reps: number }[];
}

export interface ExecutionGroup {
  /** "A". */
  key: string;
  /** "A1". */
  label: string;
  /** "Superset A" / "Circuito A". */
  heading: string;
  kind: "superset" | "circuit";
  /** 1-based. */
  position: number;
  size: number;
  /** The members' exercise indexes, in order. */
  memberIndexes: number[];
  /** This member's switch to the next one (its own rest); the last member's is the round's rest. */
  transitionSeconds: number;
  /** The rest after each round: the last member's rest. */
  roundRestSeconds: number;
}

export interface ExecutionSession {
  id: string;
  name: string;
  startedAtIso: string;
  /**
   * Server time just before this data was read. A set write the server
   * confirmed after this moment is newer than what these props show, so the
   * screen keeps its local copy of that row (see the drafts model).
   */
  loadedAtMs: number;
  notes: string | null;
  exercises: ExecutionExerciseLog[];
  /** Set when the user tried to start another day while this one is open. */
  notice: "em-andamento" | null;
  /** The user's program, for "Adicionar exercícios" when the day is empty. */
  programId: string | null;
  /** Play a short beep when a rest ends (Profile.restTimerSound). */
  restTimerSound: boolean;
  /** Vibrate at the end of a rest and on a record (Profile.hapticsEnabled, W-149). */
  haptics: boolean;
  /** No workout finished yet: this is the user's very first. */
  firstWorkout: boolean;
  /**
   * The end-of-rest notification (rest-notification.ts): `on` when the user keeps it on
   * (Profile.restEndNotification) and this server can push; `settings` when Settings shows the
   * switch that turns notifications on for a device (Lembretes), so the iPhone hint can point there.
   */
  restAlert: { on: boolean; settings: boolean };
  /**
   * What the user wrote about injuries/limitations at onboarding, echoed at
   * the top of their first few workouts; null afterwards or when empty.
   */
  limitations: string | null;
  /**
   * Open since an earlier day or for over 8 h, and not a live session still
   * under 8 h (lib/training/stale.ts assessOpenSession showSince): the header
   * shows since when instead of the clock.
   */
  stale: {
    /** "sáb, 20/09", or "07:05" when opened earlier today. */
    since: string;
    /**
     * The day it would be saved as ("20/09") by "Salvar como feito em…": the
     * day its first bout of sets ended (staleSaveTiming). Null when that is
     * today — then there is nothing to backdate.
     */
    saveAsDay: string | null;
    /**
     * Untouched for 2 h+ (Today lists it as "não finalizado"): saving it on
     * its own day is the suggested finish. False once it was continued today —
     * then saving with today's date comes first and its own day stays offered.
     */
    leftOpen: boolean;
  } | null;
  /**
   * The program week this workout counts in and its guidance (W-054): the
   * header's "Sem. 5 · alvo RIR 1" and "Instruções da semana". Each
   * exercise's rirTarget already follows the week (its own target moved by
   * the wave, never below its floor: week-guidance weekRirTarget). Null
   * outside a program or without guidance for the week.
   */
  week: {
    /** "Sem. 5", "Sem. de entrada". */
    label: string;
    /** "Semana 5 de 13". */
    title: string;
    rirTarget: number | null;
    notePt: string | null;
    setsNotePt: string | null;
    deload: boolean;
    test: boolean;
  } | null;
}
