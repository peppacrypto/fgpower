import { describe, expect, it, vi } from "vitest";

// The screen's module imports server actions (Prisma): the pure helpers under test don't call them.
vi.mock("@/lib/actions/workouts", () => ({}));
vi.mock("@/lib/actions/exercise-notes", () => ({}));
vi.mock("@/lib/actions/gym", () => ({}));

import { additiveGrid } from "@/lib/training/load-grid";
import { buildRows, loadQuestion, settledKindPending } from "./workout-execution-client";
import type { ExecutionExerciseLog, ExecutionSession, ExecutionSetLog } from "./types";

const session = { loadedAtMs: 0 } as ExecutionSession;

function set(id: string, setNumber: number, over: Partial<ExecutionSetLog> = {}): ExecutionSetLog {
  return {
    id,
    setNumber,
    setType: "WORKING",
    isExtra: false,
    weightKg: null,
    reps: null,
    rir: null,
    isCompleted: false,
    notes: null,
    ...over,
  };
}

function exercise(over: Partial<ExecutionExerciseLog> = {}): ExecutionExerciseLog {
  return {
    id: "log",
    exerciseId: "ex",
    exerciseName: "Supino",
    exerciseSlug: "supino",
    imageUrl: null,
    demoUrl: null,
    demoStillUrl: null,
    demoSize: "compact",
    sortOrder: 0,
    prescribedSets: 3,
    warmupSets: 0,
    repMin: 8,
    repMax: 10,
    rirTarget: null,
    restSeconds: 90,
    wasSkipped: false,
    substitutedFromName: null,
    notes: null,
    persistentNote: null,
    sets: [],
    previousSets: [],
    lastTime: null,
    advice: null,
    strategy: "DOUBLE",
    loadGrid: additiveGrid(2.5),
    loadGridText: "",
    loadStepKg: null,
    defaultLoad: { text: "", source: "gym" },
    gear: [],
    blocked: false,
    inPlan: true,
    bodyweight: false,
    timed: false,
    group: null,
    replaced: false,
    recordBars: [],
    ...over,
  } as ExecutionExerciseLog;
}

const rowsOf = (ex: ExecutionExerciseLog, kindPending = {}) => buildRows(ex, {}, session, {}, {}, false, kindPending);

describe("buildRows: rows the user marked as warm-up", () => {
  // Two program warm-ups (A1, A2), then set 3 marked, then the prescribed rows and the replacement.
  const marked = exercise({
    warmupSets: 2,
    sets: [
      set("w1", 1, { setType: "WARMUP" }),
      set("w2", 2, { setType: "WARMUP" }),
      set("s3", 3, { setType: "WARMUP", weightKg: 40, reps: 10, isCompleted: true }),
      set("s4", 4, { weightKg: 80, reps: 8, isCompleted: true }),
      set("s5", 5),
      set("s6", 6),
    ],
    previousSets: [{ weightKg: 80, reps: 8, rir: null, isExtra: false }],
  });

  it("shows a marked row after the program's warm-ups, with no grey numbers, and renumbers the working rows", () => {
    const rows = rowsOf(marked);
    expect(rows.warmups.map((r) => [r.id, r.ordinal, r.marked === true])).toEqual([
      ["w1", 1, false],
      ["w2", 2, false],
      ["s3", 3, true],
    ]);
    expect(rows.warmups[2].suggestion).toEqual({ weightKg: null, reps: null });
    expect(rows.prescribed.map((r) => [r.id, r.ordinal])).toEqual([
      ["s4", 1],
      ["s5", 2],
      ["s6", 3],
    ]);
  });

  it("ramps only the program's warm-ups (the two-set ramp to the first working load)", () => {
    const rows = rowsOf(marked);
    // Two program rows: 50% × 8 and 70% × 4 of the 80 kg typed in the first working row.
    expect(rows.warmups[0].suggestion).toEqual({ weightKg: 40, reps: 8 });
    expect(rows.warmups[1].suggestion).toEqual({ weightKg: 55, reps: 4 });
  });

  it("never marks a record on a marked row", () => {
    const ex = { ...marked, recordBars: [{ weightKg: 40, reps: 8 }] };
    const rows = rowsOf(ex);
    expect(rows.warmups[2].record).toBeUndefined();
  });

  it("a program warm-up is never 'marked'", () => {
    const rows = rowsOf(exercise({ warmupSets: 1, sets: [set("w1", 1, { setType: "WARMUP" }), set("s2", 2)] }));
    expect(rows.warmups[0].marked).toBeUndefined();
  });
});

describe("buildRows: a kind change on its way to the server", () => {
  const ex = exercise({
    sets: [set("s1", 1, { weightKg: 40, reps: 10, isCompleted: true }), set("s2", 2), set("s3", 3)],
    recordBars: [{ weightKg: 40, reps: 8 }],
  });

  it("moves a row being marked to the warm-ups at once, busy until the server shows it", () => {
    expect(rowsOf(ex).prescribed[0].record).toBe(true);
    const rows = rowsOf(ex, { s1: true });
    expect(rows.warmups.map((r) => [r.id, r.marked, r.kindBusy])).toEqual([["s1", true, true]]);
    expect(rows.prescribed.map((r) => [r.id, r.ordinal])).toEqual([
      ["s2", 1],
      ["s3", 2],
    ]);
    // Its record goes with it: a warm-up never counts.
    expect(rows.warmups[0].record).toBeUndefined();
  });

  it("brings a row being counted again back to the working rows, busy", () => {
    const markedEx = exercise({
      sets: [set("s1", 1, { setType: "WARMUP", weightKg: 40, reps: 10, isCompleted: true }), set("s2", 2), set("s3", 3), set("s4", 4)],
    });
    expect(rowsOf(markedEx).warmups[0].marked).toBe(true);
    const rows = rowsOf(markedEx, { s1: false });
    expect(rows.warmups).toEqual([]);
    expect(rows.prescribed[0]).toMatchObject({ id: "s1", ordinal: 1, kindBusy: true });
  });

  it("is not busy once the server's data agrees", () => {
    const shown = exercise({ sets: [set("s1", 1, { setType: "WARMUP" }), set("s2", 2)] });
    expect(rowsOf(shown, { s1: true }).warmups[0].kindBusy).toBeUndefined();
  });
});

describe("settledKindPending", () => {
  const sets = new Map([
    ["a", set("a", 1, { setType: "WARMUP" })],
    ["b", set("b", 2)],
  ]);

  it("drops what the server shows and rows that are gone, keeps what it doesn't show yet", () => {
    expect(settledKindPending({ a: true, b: true, gone: false }, sets)).toEqual({ b: true });
    expect(settledKindPending({ a: false, b: false }, sets)).toEqual({ a: false });
  });

  it("returns the same object when nothing settled (no re-render)", () => {
    const pending = { b: true };
    expect(settledKindPending(pending, sets)).toBe(pending);
  });
});

describe("loadQuestion: the warm-up question and its 'É aquecimento'", () => {
  const history = [
    { weightKg: 80, reps: 8, rir: null, isExtra: false },
    { weightKg: 80, reps: 8, rir: null, isExtra: false },
  ];
  const ex = exercise({ sets: [set("s1", 1), set("s2", 2), set("s3", 3)], previousSets: history });

  it("asks 40 kg against last time's 80 kg (exactly 50%, which the typo guard lets through)", () => {
    expect(loadQuestion(ex, rowsOf(ex), "s1", 40, {})).toEqual({ kg: 40, text: "40 kg? Último: 80 kg", warmup: true });
  });

  it("asks up to 60% inclusive, not above", () => {
    expect(loadQuestion(ex, rowsOf(ex), "s1", 48, {})?.warmup).toBe(true);
    expect(loadQuestion(ex, rowsOf(ex), "s1", 50, {})).toBeNull();
  });

  it("is not asked again for a number already confirmed for the row", () => {
    expect(loadQuestion(ex, rowsOf(ex), "s1", 40, { s1: 40 })).toBeNull();
  });

  it("after a done working set: a back-off is not asked, and the typo guard never offers 'É aquecimento'", () => {
    const done = { ...ex, sets: [set("s1", 1, { weightKg: 80, reps: 8, isCompleted: true }), set("s2", 2), set("s3", 3)] };
    expect(loadQuestion(done, rowsOf(done), "s2", 40, {})).toBeNull();
    expect(loadQuestion(done, rowsOf(done), "s2", 20, {})).toMatchObject({ kg: 20, warmup: false });
  });

  it("the typo guard keeps its own text; a big jump up never offers 'É aquecimento'", () => {
    expect(loadQuestion(ex, rowsOf(ex), "s1", 30, {})).toMatchObject({ text: "30 kg? Último: 80 kg", warmup: true });
    expect(loadQuestion(ex, rowsOf(ex), "s1", 225, {})).toMatchObject({ warmup: false });
  });

  describe("against the row's own planned load when the advice planned one per row", () => {
    const advice = (kind: "hold" | "decrease", loadKg: number, rowLoadsKg: number[], headline: string) => ({
      kind,
      loadKg,
      targetReps: 9,
      headline,
      reason: "",
      rowLoadsKg,
      whyHref: null,
    });
    const three = [set("s1", 1), set("s2", 2), set("s3", 3)];

    it("a ramp's light first row, typed as planned, is no warm-up", () => {
      const ramp = exercise({
        sets: three,
        previousSets: [
          { weightKg: 40, reps: 10, rir: null, isExtra: false },
          { weightKg: 60, reps: 10, rir: null, isExtra: false },
          { weightKg: 80, reps: 8, rir: null, isExtra: false },
        ],
        advice: advice("hold", 80, [40, 60, 80], "Repita as cargas · busque 9 reps"),
      });
      expect(loadQuestion(ramp, rowsOf(ramp), "s1", 40, {})).toBeNull();
      // Far under the row's own plan it still asks, against that plan.
      expect(loadQuestion(ramp, rowsOf(ramp), "s1", 20, {})).toEqual({ kg: 20, text: "20 kg? Sugerido: 40 kg", warmup: true });
    });

    it("the load a 'volte para' asks for is no warm-up", () => {
      const back = exercise({
        sets: three,
        previousSets: [
          { weightKg: 100, reps: 3, rir: null, isExtra: false },
          { weightKg: 60, reps: 10, rir: null, isExtra: false },
          { weightKg: 60, reps: 10, rir: null, isExtra: false },
        ],
        advice: advice("decrease", 60, [60, 60, 60], "↓ Volte para 60 kg · busque 10 reps"),
      });
      expect(loadQuestion(back, rowsOf(back), "s1", 60, {})).toBeNull();
    });
  });

  it("is never asked without history, on bodyweight or timed exercises", () => {
    const fresh = exercise({ sets: ex.sets });
    expect(loadQuestion(fresh, rowsOf(fresh), "s1", 40, {})).toBeNull();
    const bw = { ...ex, bodyweight: true };
    expect(loadQuestion(bw, rowsOf(bw), "s1", 45, {})).toBeNull();
    const timed = { ...ex, timed: true };
    expect(loadQuestion(timed, rowsOf(timed), "s1", 45, {})).toBeNull();
  });
});
