import { describe, expect, it } from "vitest";
import { DEFAULT_GYM_LOADS, additiveGrid, loadGridFor } from "@/lib/training/load-grid";
import {
  adviceFromLastTime,
  adviceInSeconds,
  firstTimeReps,
  formatDecimal,
  formatSet,
  isBodyweightEquipment,
  isBodyweightExercise,
  isExerciseDone,
  isLoadedCarry,
  isTimedHold,
  parseDecimalInput,
  planRows,
  progressionPrincipleSlug,
  suggestFor,
  warmupSuggestions,
  type PlanSet,
} from "./set-plan";

let n = 0;
function set(partial: Partial<PlanSet>): PlanSet {
  n++;
  return {
    id: `s${n}`,
    setNumber: n,
    setType: "WORKING",
    isExtra: false,
    isCompleted: false,
    weightKg: null,
    reps: null,
    ...partial,
  };
}

describe("planRows", () => {
  it("splits warm-ups, prescribed and extras with their own 1-based ordinals", () => {
    const sets = [
      set({ setNumber: 1, setType: "WARMUP" }),
      set({ setNumber: 2, setType: "WARMUP" }),
      set({ setNumber: 3 }),
      set({ setNumber: 4 }),
      set({ setNumber: 5 }),
      set({ setNumber: 6, isExtra: true }),
    ];
    const { warmups, prescribed, extras } = planRows(sets);
    expect(warmups.map((r) => r.ordinal)).toEqual([1, 2]);
    expect(prescribed.map((r) => [r.set.setNumber, r.ordinal])).toEqual([
      [3, 1],
      [4, 2],
      [5, 3],
    ]);
    expect(extras.map((r) => [r.kind, r.ordinal])).toEqual([["EXTRA", 1]]);
  });

  it("orders by setNumber regardless of input order", () => {
    const sets = [set({ setNumber: 3 }), set({ setNumber: 1 }), set({ setNumber: 2 })];
    expect(planRows(sets).prescribed.map((r) => r.set.setNumber)).toEqual([1, 2, 3]);
  });
});

describe("isExerciseDone", () => {
  it("needs every prescribed set, ignoring warm-ups and extras", () => {
    const sets = [
      set({ setNumber: 1, setType: "WARMUP" }),
      set({ setNumber: 2, isCompleted: true }),
      set({ setNumber: 3, isCompleted: true }),
      set({ setNumber: 4, isExtra: true }),
    ];
    expect(isExerciseDone(sets)).toBe(true);
    expect(isExerciseDone([...sets, set({ setNumber: 5 })])).toBe(false);
  });

  it("counts a skipped exercise as done", () => {
    expect(isExerciseDone([set({})], true)).toBe(true);
  });
});

describe("suggestFor", () => {
  const previous = [
    { weightKg: 40, reps: 10 },
    { weightKg: 42.5, reps: 9 },
    { weightKg: 42.5, reps: 8 },
    { weightKg: 20, reps: 15, isExtra: true },
  ];
  const ctx = { previous };

  it("matches last time's set by working-set position, not raw setNumber", () => {
    expect(suggestFor("PRESCRIBED", 1, null, ctx)).toEqual({ weightKg: 40, reps: 10 });
    expect(suggestFor("PRESCRIBED", 3, null, ctx)).toEqual({ weightKg: 42.5, reps: 8 });
  });

  it("carries today's load from the row above, keeping last time's reps", () => {
    expect(suggestFor("PRESCRIBED", 2, { weightKg: 45, reps: 10 }, ctx)).toEqual({ weightKg: 45, reps: 9 });
  });

  it("falls back to last time's last prescribed set beyond its count", () => {
    expect(suggestFor("PRESCRIBED", 5, null, ctx)).toEqual({ weightKg: 42.5, reps: 8 });
  });

  it("suggests the progression's load and reps over a copy of last time", () => {
    const target = { kind: "increase" as const, loadKg: 45, targetReps: 8 };
    expect(suggestFor("PRESCRIBED", 1, null, { previous, target })).toEqual({ weightKg: 45, reps: 8 });
    expect(suggestFor("PRESCRIBED", 3, null, { previous, target })).toEqual({ weightKg: 45, reps: 8 });
    // What the user just lifted still wins for the load.
    expect(suggestFor("PRESCRIBED", 2, { weightKg: 42.5, reps: 8 }, { previous, target })).toEqual({
      weightKg: 42.5,
      reps: 8,
    });
    // A hold without a rep target keeps last time's reps.
    expect(
      suggestFor("PRESCRIBED", 2, null, { previous, target: { kind: "hold", loadKg: 42.5, targetReps: null } }),
    ).toEqual({
      weightKg: 42.5,
      reps: 9,
    });
  });

  it("holding the load, never asks a set for fewer reps than it did last time at that load", () => {
    // Last time 40 kg × 12, 10, 9 on 8–12: "Mantenha 40 kg · busque 10 reps".
    const last = [12, 10, 9].map((reps) => ({ weightKg: 40, reps }));
    const hold = { kind: "hold" as const, loadKg: 40, targetReps: 10 };
    const reps = [1, 2, 3].map((n) => suggestFor("PRESCRIBED", n, null, { previous: last, target: hold }).reps);
    expect(reps).toEqual([12, 10, 10]);
    // A different load today (typed in the row above): last time's reps at 40 kg don't apply.
    expect(suggestFor("PRESCRIBED", 2, { weightKg: 45, reps: 8 }, { previous: last, target: hold })).toEqual({
      weightKg: 45,
      reps: 10,
    });
    // Below the range ("complete 8 reps"): the target is the floor.
    const below = [8, 8, 6].map((r) => ({ weightKg: 40, reps: r }));
    const complete = { kind: "hold" as const, loadKg: 40, targetReps: 8 };
    expect([1, 2, 3].map((n) => suggestFor("PRESCRIBED", n, null, { previous: below, target: complete }).reps)).toEqual([
      8, 8, 8,
    ]);
    // Going up a load, the new load starts from the bottom of the range.
    const up = { kind: "increase" as const, loadKg: 42.5, targetReps: 8 };
    expect(suggestFor("PRESCRIBED", 1, null, { previous: last, target: up })).toEqual({ weightKg: 42.5, reps: 8 });
  });

  it("never applies the progression to extras", () => {
    expect(suggestFor("EXTRA", 1, null, { previous, target: { kind: "increase", loadKg: 45, targetReps: 8 } })).toEqual({
      weightKg: 20,
      reps: 15,
    });
  });

  it("leaves warm-ups to warmupSuggestions", () => {
    expect(suggestFor("WARMUP", 1, { weightKg: 45, reps: 10 }, ctx)).toEqual({ weightKg: null, reps: null });
  });

  it("with no history suggests only the prescribed reps, so ✓ just needs the load", () => {
    expect(suggestFor("PRESCRIBED", 1, null, { previous: [] })).toEqual({ weightKg: null, reps: null });
    expect(suggestFor("PRESCRIBED", 1, null, { previous: [], prescribedReps: 12 })).toEqual({ weightKg: null, reps: 12 });
    // The row above (just lifted) comes before the prescription.
    expect(suggestFor("PRESCRIBED", 2, { weightKg: 30, reps: 10 }, { previous: [], prescribedReps: 12 })).toEqual({
      weightKg: 30,
      reps: 10,
    });
  });
});

describe("suggestFor with a per-row plan (after different loads, P18)", () => {
  // Last time 60 × 10, 65 × 9, 70 × 8: "Repita as cargas · busque 9 reps".
  const previous = [
    { weightKg: 60, reps: 10 },
    { weightKg: 65, reps: 9 },
    { weightKg: 70, reps: 8 },
  ];
  const pyramid = { kind: "hold" as const, loadKg: 70, targetReps: 9, rowLoadsKg: [60, 65, 70] };
  const ctx = { previous, target: pyramid };
  const row = (n: number, above: Parameters<typeof suggestFor>[2] = null, c: Parameters<typeof suggestFor>[3] = ctx) =>
    suggestFor("PRESCRIBED", n, above, c);

  it("gives each row its own planned load, never fewer reps than last time at that load", () => {
    expect([1, 2, 3].map((n) => row(n))).toEqual([
      { weightKg: 60, reps: 10 },
      { weightKg: 65, reps: 9 },
      { weightKg: 70, reps: 9 },
    ]);
  });

  it("a row done at its planned load leaves the rows below on their own plan, even with the row between still empty", () => {
    expect(row(2, { weightKg: 60, reps: 10, ordinal: 1 }).weightKg).toBe(65);
    expect(row(3, { weightKg: 60, reps: 10, ordinal: 1 }).weightKg).toBe(70);
    expect(row(3, { weightKg: 65, reps: 9, ordinal: 2 }).weightKg).toBe(70);
  });

  it("what the user just lifted carries down across rows that share a planned load", () => {
    const flat = { previous, target: { kind: "decrease" as const, loadKg: 70, targetReps: 9, rowLoadsKg: [60, 70, 70] } };
    expect(row(3, { weightKg: 72.5, reps: 9, ordinal: 2 }, flat).weightKg).toBe(72.5);
    // A different load in row 1 stays in row 1.
    expect(row(2, { weightKg: 62.5, reps: 10, ordinal: 1 }, flat).weightKg).toBe(70);
    expect(row(3, { weightKg: 62.5, reps: 10, ordinal: 1 }, flat).weightKg).toBe(70);
    const even = { previous, target: { kind: "hold" as const, loadKg: 75, targetReps: 8, rowLoadsKg: [75, 75, 75] } };
    expect(row(2, { weightKg: 77.5, reps: 8, ordinal: 1 }, even).weightKg).toBe(77.5);
    // A load from a row of unknown position (an extra) always carries.
    expect(row(3, { weightKg: 50, reps: 12 }).weightKg).toBe(50);
  });

  it("rows past the plan take its last load; extras ignore it", () => {
    expect(row(4)).toEqual({ weightKg: 70, reps: 9 });
    expect(suggestFor("EXTRA", 1, null, { previous: [...previous, { weightKg: 40, reps: 15, isExtra: true }], target: pyramid })).toEqual({
      weightKg: 40,
      reps: 15,
    });
  });

  it("a step back floors the rows it leaves at last time's load", () => {
    // Last time 60 × 10, 70 × 8, 80 × 5: "↓ Volte para 70 kg · busque 9 reps".
    const last = [
      { weightKg: 60, reps: 10 },
      { weightKg: 70, reps: 8 },
      { weightKg: 80, reps: 5 },
    ];
    const back = { kind: "decrease" as const, loadKg: 70, targetReps: 9, rowLoadsKg: [60, 70, 70] };
    expect([1, 2, 3].map((n) => suggestFor("PRESCRIBED", n, null, { previous: last, target: back }))).toEqual([
      { weightKg: 60, reps: 10 },
      { weightKg: 70, reps: 9 },
      { weightKg: 70, reps: 9 },
    ]);
  });

  it("without a plan nothing changes: the row above always carries", () => {
    const one = { previous, target: { kind: "hold" as const, loadKg: 70, targetReps: 9 } };
    expect(row(3, { weightKg: 60, reps: 10, ordinal: 1 }, one).weightKg).toBe(60);
    expect(row(1, null, one).weightKg).toBe(70);
    expect(row(1, null, { previous, target: { ...one.target, rowLoadsKg: [] } }).weightKg).toBe(70);
  });
});

describe("bodyweight exercises", () => {
  it("are the BODYWEIGHT and NONE equipment categories", () => {
    expect(isBodyweightEquipment("BODYWEIGHT")).toBe(true);
    expect(isBodyweightEquipment("NONE")).toBe(true);
    expect(isBodyweightEquipment("FREE_WEIGHT")).toBe(false);
    expect(isBodyweightEquipment("SPECIALTY")).toBe(false);
    expect(isBodyweightEquipment(null)).toBe(false);
  });

  it("isBodyweightExercise: a stretch logs reps/seconds with no kg, including a foam roller (SPECIALTY)", () => {
    // Every mobility drill is loadless, whatever its equipment — so ✓ never waits for a weight.
    expect(isBodyweightExercise({ category: "STRETCHING", equipment: null })).toBe(true);
    expect(isBodyweightExercise({ category: "STRETCHING", equipment: { category: "SPECIALTY" } })).toBe(true);
    // Non-stretch still follows the equipment category.
    expect(isBodyweightExercise({ category: "STRENGTH", equipment: { category: "BODYWEIGHT" } })).toBe(true);
    expect(isBodyweightExercise({ category: "STRENGTH", equipment: { category: "FREE_WEIGHT" } })).toBe(false);
    expect(isBodyweightExercise({ category: "STRENGTH", equipment: null })).toBe(false);
  });

  it("suggest 0 kg (no extra load), so ✓ needs nothing typed on a first time", () => {
    expect(suggestFor("PRESCRIBED", 1, null, { previous: [], prescribedReps: 15, bodyweight: true })).toEqual({
      weightKg: 0,
      reps: 15,
    });
    // Extra load lifted last time, or typed in the row above, still comes first.
    expect(
      suggestFor("PRESCRIBED", 1, null, { previous: [{ weightKg: 10, reps: 8 }], prescribedReps: 10, bodyweight: true }),
    ).toEqual({ weightKg: 10, reps: 8 });
    expect(
      suggestFor("PRESCRIBED", 2, { weightKg: 5, reps: 9 }, { previous: [], prescribedReps: 10, bodyweight: true }),
    ).toEqual({ weightKg: 5, reps: 9 });
    // Warm-ups are still left to warmupSuggestions.
    expect(suggestFor("WARMUP", 1, null, { previous: [], bodyweight: true })).toEqual({ weightKg: null, reps: null });
  });
});

describe("isTimedHold", () => {
  it("knows the holds whose reps are always seconds", () => {
    expect(isTimedHold({ slug: "plank" })).toBe(true);
    expect(isTimedHold({ slug: "side-bridge" })).toBe(true);
    // Loaded, timed by every program that uses it: the summary and the
    // exercise history (which know only the slug) must say seconds too.
    expect(isTimedHold({ slug: "plate-pinch" })).toBe(true);
    expect(isTimedHold({ slug: "wall-lateral-press-hold" })).toBe(true);
    expect(isTimedHold({ slug: "step-back-burpee" })).toBe(true);
    expect(isTimedHold({ slug: "mountain-climbers" })).toBe(true);
    expect(isTimedHold({ slug: "pushups" })).toBe(false);
    expect(isTimedHold({ slug: "body-up", notes: null })).toBe(false);
  });

  it("reads program notes that say the numbers are seconds", () => {
    for (const notes of [
      "Os números são o tempo em segundos. Aperte os glúteos.",
      "Os números são SEGUNDOS (20-40 s por série). Contraia glúteos e abdômen.",
      "As repetições são segundos. Mantenha glúteos e abdômen contraídos.",
      "Aqui as repetições significam segundos de sustentação.",
      "Prancha isométrica de 30 a 60 segundos por série (aqui as 'reps' representam segundos).",
      "As 'reps' são segundos de sustentação: mantenha 20 a 40 s por série.",
      "As repetições = segundos de sustentação por mão.",
      "SEGUNDOS de sustentação por lado, não repetições. Quadril alto.",
    ]) {
      expect(isTimedHold({ slug: "some-hold", notes }), notes).toBe(true);
    }
  });

  it("doesn't take a loose mention of seconds for a timed hold", () => {
    for (const notes of [
      "Progrida por reps e por tempo (2 a 3 s na descida).",
      "Os números são metros (ou segundos) por série.",
      "Contrações isométricas de ~10 s (cada rep = uma sustentação).",
      "Desça em 3 segundos até alongar o peito.",
    ]) {
      expect(isTimedHold({ slug: "x", notes }), notes).toBe(false);
    }
  });
});

describe("formatSet", () => {
  const plain = (s: string) => s.replace(/\u00a0/g, " ");
  it("prints load × reps, and no '0 kg ×' for a set without load", () => {
    expect(plain(formatSet(60, 10))).toBe("60 kg × 10");
    expect(plain(formatSet(42.5, 8))).toBe("42,5 kg × 8");
    expect(plain(formatSet(0, 12))).toBe("× 12");
    expect(plain(formatSet(null, 12))).toBe("— × 12");
    expect(plain(formatSet(60, null))).toBe("60 kg × —");
  });

  it("prints a hold's reps as seconds", () => {
    expect(plain(formatSet(0, 45, { timed: true }))).toBe("45 s");
    expect(plain(formatSet(10, 30, { timed: true }))).toBe("10 kg × 30 s");
    expect(plain(formatSet(0, null, { timed: true }))).toBe("—");
  });
});

describe("firstTimeReps", () => {
  it("aims for the top of a hypertrophy range and the bottom of a heavy one", () => {
    expect(firstTimeReps(8, 12)).toBe(12);
    expect(firstTimeReps(5, 8)).toBe(8);
    expect(firstTimeReps(3, 5)).toBe(3);
    expect(firstTimeReps(4, 6)).toBe(4);
    expect(firstTimeReps(0, 0)).toBeNull();
  });

  it("with the body's own weight, aims for the bottom of the range", () => {
    expect(firstTimeReps(8, 15, { bodyweight: true })).toBe(8);
    expect(firstTimeReps(20, 45, { bodyweight: true })).toBe(20);
    expect(firstTimeReps(10, 10, { bodyweight: true })).toBe(10);
    expect(firstTimeReps(0, 0, { bodyweight: true })).toBeNull();
  });
});

describe("warmupSuggestions", () => {
  it("ramps ~50% × 8 and ~70% × 4 of the working load, on the load step", () => {
    expect(warmupSuggestions(2, 100, additiveGrid(2.5))).toEqual([
      { weightKg: 50, reps: 8 },
      { weightKg: 70, reps: 4 },
    ]);
    expect(warmupSuggestions(2, 62.5, additiveGrid(2.5))).toEqual([
      { weightKg: 32.5, reps: 8 },
      { weightKg: 45, reps: 4 },
    ]);
    expect(warmupSuggestions(1, 80, additiveGrid(2.5))).toEqual([{ weightKg: 47.5, reps: 5 }]);
    expect(warmupSuggestions(3, 100, additiveGrid(5))).toEqual([
      { weightKg: 40, reps: 8 },
      { weightKg: 60, reps: 5 },
      { weightKg: 80, reps: 3 },
    ]);
  });

  it("has one entry per warm-up, empty without a known load or when it rounds to nothing", () => {
    expect(warmupSuggestions(2, null, additiveGrid(2.5))).toEqual([
      { weightKg: null, reps: null },
      { weightKg: null, reps: null },
    ]);
    expect(warmupSuggestions(1, 2.5, additiveGrid(2.5))).toEqual([{ weightKg: null, reps: null }]);
    expect(warmupSuggestions(4, 100, additiveGrid(2.5))).toHaveLength(4);
    expect(warmupSuggestions(0, 100, additiveGrid(2.5))).toEqual([]);
  });
});

describe("adviceFromLastTime", () => {
  const prescribed = { repMin: 5, repMax: 8, rirTarget: 2 };
  const done = (w: number, reps: number[], isExtra = false) =>
    reps.map((r) => ({ weightKg: w, reps: r, rir: 2, isExtra }));

  it("goes up once every prescribed set hit the top of the range", () => {
    const a = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: done(60, [8, 8, 8, 8]), prescribedSets: 4 },
      grid: additiveGrid(2.5),
    });
    expect(a).toMatchObject({ kind: "increase", loadKg: 62.5, targetReps: 5 });
  });

  it("ignores extras: they neither count toward nor block the prescription", () => {
    const a = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: [...done(60, [8, 8, 8, 8]), ...done(40, [3], true)], prescribedSets: 4 },
      grid: additiveGrid(2.5),
    });
    expect(a?.kind).toBe("increase");
  });

  it("holds the load when fewer sets than prescribed were done", () => {
    const a = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: done(60, [8]), prescribedSets: 4 },
      grid: additiveGrid(2.5),
    });
    expect(a).toMatchObject({ kind: "hold", loadKg: 60, targetReps: null });
    expect(a?.headline).toContain("faça as 4 séries");
  });

  it("asks for all the sets before the extra reps a coarse jump needs", () => {
    // 2 of 3 sets at the top with 12 kg dumbbells: the next one (14 kg) would ask for 15 reps first —
    // but the missing set comes before that.
    const dumbbells = loadGridFor("DUMBBELL", DEFAULT_GYM_LOADS);
    const a = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed: { repMin: 8, repMax: 12, rirTarget: 2 },
      lastTime: { sets: done(12, [12, 12]), prescribedSets: 3 },
      grid: dumbbells,
    });
    expect(a).toMatchObject({ kind: "hold", loadKg: 12, targetReps: null });
    expect(a?.headline).toContain("faça as 3 séries");
  });

  it("uses the program's load step and says nothing without history", () => {
    const a = adviceFromLastTime({
      strategy: "LINEAR_LOAD",
      prescribed,
      lastTime: { sets: done(100, [5, 5, 5]), prescribedSets: 3 },
      grid: additiveGrid(5),
    });
    expect(a).toMatchObject({ kind: "increase", loadKg: 105 });
    expect(adviceFromLastTime({ strategy: "DOUBLE", prescribed, lastTime: null, grid: additiveGrid(2.5) })).toBeNull();
    expect(
      adviceFromLastTime({ strategy: "DOUBLE", prescribed, lastTime: { sets: done(20, [8], true), prescribedSets: 0 }, grid: additiveGrid(2.5) }),
    ).toBeNull();
  });

  it("speaks in seconds for a loaded hold (plate-pinch)", () => {
    const pinch = { repMin: 20, repMax: 30, rirTarget: 1 };
    const sec = (t: string | undefined) => (t ?? "").replace(/\u00a0/g, " ");
    const hold = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed: pinch,
      lastTime: { sets: [30, 25, 22].map((r) => ({ weightKg: 10, reps: r, rir: 1, isExtra: false })), prescribedSets: 3 },
      grid: additiveGrid(2.5),
      timed: true,
    });
    expect(hold).toMatchObject({ kind: "hold", loadKg: 10, targetReps: 23 });
    expect(sec(hold?.headline)).toBe("Mantenha 10 kg · segure 23 s");
    expect(sec(hold?.reason)).toBe("Suba a carga quando segurar 30 s em todas");

    const up = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed: pinch,
      lastTime: { sets: [30, 30, 30].map((r) => ({ weightKg: 10, reps: r, rir: 1, isExtra: false })), prescribedSets: 3 },
      grid: additiveGrid(2.5),
      timed: true,
    });
    expect(up).toMatchObject({ kind: "increase", loadKg: 12.5 });
    expect(sec(up?.reason)).toBe("30 s em todas as séries com RIR ≥ 1");
    expect(`${up?.headline} ${up?.reason}`).not.toMatch(/reps/);

    const same = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed: pinch,
      lastTime: { sets: [30, 25, 22].map((r) => ({ weightKg: 10, reps: r, rir: 1, isExtra: false })), prescribedSets: 3 },
      grid: additiveGrid(2.5),
    });
    expect(same?.headline).toContain("busque 23 reps");
  });

  it("rewrites every reps wording next-load uses into seconds", () => {
    const sec = (headline: string, reason: string) => {
      const a = adviceInSeconds({ headline, reason });
      return `${a.headline} | ${a.reason}`.replace(/\u00a0/g, " ");
    };
    expect(sec("Mantenha 10 kg · complete 20 reps", "Alguma série ficou abaixo de 20 reps")).toBe(
      "Mantenha 10 kg · segure 20 s | Alguma série ficou abaixo de 20 s",
    );
    expect(sec("↑ Suba para 12,5 kg", "20+ reps em todas as séries")).toBe("↑ Suba para 12,5 kg | 20+ s em todas as séries");
    expect(
      sec(
        "Mantenha 10 kg · 30 reps com RIR 1",
        "Fez 30 reps em todas, mas com RIR 0 (alvo 1) — suba quando sobrarem mais reps",
      ),
    ).toBe("Mantenha 10 kg · 30 s com RIR 1 | Segurou 30 s em todas, mas com RIR 0 (alvo 1) — suba quando sobrarem mais segundos");
    expect(sec("Mantenha 10 kg · todas as séries com essa carga", "Suba quando fizer 30 reps em todas as séries com 10 kg")).toBe(
      "Mantenha 10 kg · todas as séries com essa carga | Suba quando segurar 30 s em todas as séries com 10 kg",
    );
  });

  it("rewrites the wording after different loads into seconds too", () => {
    const sec = (headline: string, reason: string) => {
      const a = adviceInSeconds({ headline, reason });
      return `${a.headline} | ${a.reason}`.replace(/\u00a0/g, " ");
    };
    expect(sec("Repita as cargas · busque 23 reps", "Quando fizer 30 reps em todas, use 12,5 kg em todas as séries")).toBe(
      "Repita as cargas · segure 23 s | Quando segurar 30 s em todas, use 12,5 kg em todas as séries",
    );
    expect(sec("Repita as cargas · complete 20 reps", "Alguma série ficou abaixo de 20 reps")).toBe(
      "Repita as cargas · segure 20 s | Alguma série ficou abaixo de 20 s",
    );
    expect(
      sec("↓ Volte para 10 kg · busque 21 reps", "Com 12,5 kg ficou abaixo de 20 reps: 10 kg e mais reps antes de subir de novo"),
    ).toBe("↓ Volte para 10 kg · segure 21 s | Com 12,5 kg ficou abaixo de 20 s: 10 kg e mais segundos antes de subir de novo");
    expect(
      sec("↓ Sem carga extra · busque 25 reps", "Com 5 kg ficou abaixo de 20 reps: sem carga extra e mais reps antes de voltar a ela"),
    ).toBe("↓ Sem carga extra · segure 25 s | Com 5 kg ficou abaixo de 20 s: sem carga extra e mais segundos antes de voltar a ela");
    expect(
      sec("↓ Volte para 7,5 kg · busque 20 reps", "Nenhuma carga ficou em 20+ reps: um degrau abaixo da mais leve em todas as séries"),
    ).toBe("↓ Volte para 7,5 kg · segure 20 s | Nenhuma carga ficou em 20+ s: um degrau abaixo da mais leve em todas as séries");
  });

  it("after different loads, carries each row's load and speaks in seconds for a hold", () => {
    const pyramid = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed: { repMin: 8, repMax: 10, rirTarget: 2 },
      lastTime: { sets: [...done(60, [10]), ...done(65, [9]), ...done(70, [8])], prescribedSets: 3 },
      grid: additiveGrid(2.5),
    });
    expect(pyramid).toMatchObject({ kind: "hold", loadKg: 70, targetReps: 9, rowLoadsKg: [60, 65, 70] });
    expect(pyramid?.headline).toBe("Repita as cargas · busque 9 reps");

    const pinch = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed: { repMin: 20, repMax: 30, rirTarget: 1 },
      lastTime: {
        sets: [
          { weightKg: 10, reps: 30, rir: null, isExtra: false },
          { weightKg: 12.5, reps: 22, rir: null, isExtra: false },
          { weightKg: 12.5, reps: 18, rir: null, isExtra: false },
        ],
        prescribedSets: 3,
      },
      grid: additiveGrid(2.5),
      timed: true,
    });
    expect(pinch).toMatchObject({ kind: "hold", loadKg: 12.5, targetReps: 20, rowLoadsKg: [10, 12.5, 12.5] });
    expect(pinch?.headline.replace(/\u00a0/g, " ")).toBe("Repita as cargas · segure 20 s");
  });

  it("links each strategy to its science page", () => {
    expect(progressionPrincipleSlug(null)).toBe("double-progression");
    expect(progressionPrincipleSlug("LINEAR_LOAD")).toBe("progressive-overload");
    expect(progressionPrincipleSlug("RIR_BASED")).toBe("rir");
    expect(progressionPrincipleSlug("MANUAL")).toBeNull();
  });

  it("a deload holds the last load and never prescribes more (A-005)", () => {
    const a = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: done(60, [8, 8, 8]), prescribedSets: 3 }, // would normally be an increase
      grid: additiveGrid(2.5),
      deload: true,
    });
    expect(a).toMatchObject({ kind: "hold", loadKg: 60 });
    expect(a?.headline).toContain("Semana leve");
    expect(`${a?.headline} ${a?.reason}`).not.toMatch(/Suba/);
  });

  it("eases back to ~90% of the last load after a layoff, never up (A-006)", () => {
    const a = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: done(100, [8, 8, 8]), prescribedSets: 3 },
      grid: additiveGrid(2.5),
      easeBack: true,
    });
    expect(a).toMatchObject({ kind: "hold", loadKg: 90 }); // 100 * 0.9, snapped to the 2.5 step
    expect(a?.headline).toContain("Volta após pausa");
    expect(`${a?.headline} ${a?.reason}`).not.toMatch(/Suba/);
  });

  it("a deload after different loads keeps each row's own load, never the heaviest in every row", () => {
    const a = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: [...done(60, [8]), ...done(65, [8]), ...done(70, [8])], prescribedSets: 3 },
      grid: additiveGrid(2.5),
      deload: true,
    });
    expect(a).toMatchObject({ kind: "hold", loadKg: 70, targetReps: null, rowLoadsKg: [60, 65, 70] });
    expect(a?.headline).toBe("Semana leve · mantenha as cargas");
    expect(a?.reason).toBe("Deload: mesmas cargas, pare com 3+ reps na reserva — nada de subir esta semana.");
    // One load: unchanged, no per-row plan.
    const one = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: done(60, [8, 8, 8]), prescribedSets: 3 },
      grid: additiveGrid(2.5),
      deload: true,
    });
    expect(one?.headline).toBe("Semana leve · mantenha 60\u00a0kg");
    expect(one?.rowLoadsKg).toBeUndefined();
  });

  it("a set logged at 0 kg on loaded equipment is no lighter row: deload and ease-back give it the top load", () => {
    const sets = [...done(60, [10]), ...done(0, [9]), ...done(70, [8])];
    const held = adviceFromLastTime({ strategy: "DOUBLE", prescribed, lastTime: { sets, prescribedSets: 3 }, grid: additiveGrid(2.5), deload: true });
    expect(held?.rowLoadsKg).toEqual([60, 70, 70]);
    const back = adviceFromLastTime({ strategy: "DOUBLE", prescribed, lastTime: { sets, prescribedSets: 3 }, grid: additiveGrid(2.5), easeBack: true });
    expect(back?.rowLoadsKg).toEqual([55, 62.5, 62.5]);
    // Only a blank load: one load after all, no per-row plan.
    const blank = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: [...done(70, [8]), ...done(0, [8]), ...done(70, [8])], prescribedSets: 3 },
      grid: additiveGrid(2.5),
      deload: true,
    });
    expect(blank?.rowLoadsKg).toBeUndefined();
  });

  it("an ease-back after different loads eases each row on the grid", () => {
    const a = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: [...done(60, [8]), ...done(100, [8]), ...done(0, [8])], prescribedSets: 3 },
      grid: additiveGrid(2.5),
      easeBack: true,
    });
    // The blank (0 kg) row takes the top load's ease, not 0.
    expect(a).toMatchObject({ kind: "hold", loadKg: 90, targetReps: null, rowLoadsKg: [55, 90, 90] });
    expect(a?.headline).toBe("Volta após pausa · ~90% de cada carga");
    const one = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: done(100, [8, 8]), prescribedSets: 2 },
      grid: additiveGrid(2.5),
      easeBack: true,
    });
    expect(one?.headline).toBe("Volta após pausa · 90\u00a0kg");
    expect(one?.rowLoadsKg).toBeUndefined();
  });

  it("deload wins over ease-back, and neither touches a bodyweight lift (no load to ease)", () => {
    const both = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: done(80, [8, 8, 8]), prescribedSets: 3 },
      grid: additiveGrid(2.5),
      deload: true,
      easeBack: true,
    });
    expect(both?.headline).toContain("Semana leve");
    const bw = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed,
      lastTime: { sets: done(0, [12, 12, 12]), prescribedSets: 3 },
      grid: additiveGrid(2.5),
      easeBack: true,
    });
    expect(bw).toBeNull(); // top load 0 → falls through; no load-based advice
  });
});

describe("parseDecimalInput / formatDecimal", () => {
  it("accepts pt-BR comma and dot decimals", () => {
    expect(parseDecimalInput("42,5")).toBe(42.5);
    expect(parseDecimalInput(" 42.5 ")).toBe(42.5);
    expect(parseDecimalInput("10")).toBe(10);
    expect(parseDecimalInput(",5")).toBe(0.5);
  });

  it("rejects empty and garbage", () => {
    expect(parseDecimalInput("")).toBeNull();
    expect(parseDecimalInput(",")).toBeNull();
    expect(parseDecimalInput("abc")).toBeNull();
    expect(parseDecimalInput("4,2,5")).toBeNull();
    expect(parseDecimalInput("-5")).toBeNull();
  });

  it("formats with a comma and drops trailing zeros", () => {
    expect(formatDecimal(42.5)).toBe("42,5");
    expect(formatDecimal(40)).toBe("40");
    expect(formatDecimal(null)).toBe("");
  });
});

describe("isLoadedCarry (A-056)", () => {
  it("knows the loaded-carry slugs", () => {
    expect(isLoadedCarry({ slug: "farmers-walk" })).toBe(true);
    expect(isLoadedCarry({ slug: "sled-push" })).toBe(true);
    expect(isLoadedCarry({ slug: "barbell-bench-press-medium-grip" })).toBe(false);
    expect(isLoadedCarry({ slug: "plank" })).toBe(false); // a hold, not a carry
  });
  it("reads a program note that says the reps are steps/metres", () => {
    expect(isLoadedCarry({ slug: null, notes: "As 'reps' são passos: caminhe 30 a 40 passos por série." })).toBe(true);
    expect(isLoadedCarry({ slug: null, notes: "Os números são metros por série." })).toBe(true);
    expect(isLoadedCarry({ slug: null, notes: "Desça em 3 s, 10 reps controladas." })).toBe(false);
  });
});

describe("adviceFromLastTime for a bodyweight exercise", () => {
  const grid = { kind: "BODYWEIGHT" } as Parameters<typeof adviceFromLastTime>[0]["grid"];
  const prescribed = { repMin: 8, repMax: 15, rirTarget: 2 };
  const rungs = { harder: "Flexão Lenta", easier: null };
  const last = (reps: number[], prescribedSets = reps.length) => ({
    sets: reps.map((r) => ({ weightKg: 0, reps: r, rir: 2, isExtra: false })),
    prescribedSets,
  });

  it("names the next variation", () => {
    const a = adviceFromLastTime({ strategy: "DOUBLE", prescribed, lastTime: last([15, 15, 15]), grid, rungs });
    expect(a?.headline).toBe("↑ Passe para Flexão Lenta");
  });

  it("never says 0 kg: asks for all the sets first", () => {
    const a = adviceFromLastTime({ strategy: "DOUBLE", prescribed, lastTime: last([15, 15], 3), grid, rungs });
    expect(a?.headline).toBe("Faça as 3 séries");
    expect(`${a?.headline} ${a?.reason}`).not.toContain("kg");
  });

  it("keeps the variation in a deload and after a break", () => {
    const deload = adviceFromLastTime({ strategy: "DOUBLE", prescribed, lastTime: last([15, 15, 15]), grid, rungs, deload: true });
    expect(deload?.headline).toBe("Semana leve · mesma variação");
    const back = adviceFromLastTime({ strategy: "DOUBLE", prescribed, lastTime: last([15, 15, 15]), grid, rungs, easeBack: true });
    expect(back?.headline).toBe("Volta após pausa · mesma variação");
  });

  it("speaks in seconds for a hold, with no RIR", () => {
    const held = {
      sets: [
        { weightKg: 0, reps: 30, rir: null, isExtra: false },
        { weightKg: 0, reps: 25, rir: null, isExtra: false },
      ],
      prescribedSets: 2,
    };
    const a = adviceFromLastTime({
      strategy: "DOUBLE",
      prescribed: { repMin: 20, repMax: 45, rirTarget: null },
      lastTime: held,
      grid,
      rungs: { harder: "Prancha Serrote", easier: null },
      timed: true,
    });
    expect(a?.headline).toBe("Segure 26\u00a0s");
    expect(a?.reason).toContain("quando segurar 45\u00a0s em todas");
  });
});
