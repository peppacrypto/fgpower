import { describe, expect, it } from "vitest";
import { additiveGrid } from "@/lib/training/load-grid";
import { adviseNextLoad, loadVerdict } from "./next-load";
import { DEFAULT_GYM_LOADS, extendedRepCap, loadGridFor } from "./load-grid";

const S = " ";
const prescribed = { repMin: 8, repMax: 12, rirTarget: 2 };
const sets = (w: number, reps: number[], rir: number | null = 2) => reps.map((r) => ({ weightKg: w, reps: r, rir }));

describe("adviseNextLoad", () => {
  it("suggests the next load once every set reached the top of the range", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(60, [12, 12, 12]), grid: additiveGrid(2.5) });
    expect(a).toMatchObject({ kind: "increase", loadKg: 62.5, targetReps: 8 });
    expect(a?.headline).toBe(`↑ Suba para 62,5${S}kg`);
    expect(a?.reason).toBe("12 reps em todas as séries com RIR ≥ 2");
  });

  it("holds the load and asks for one more rep inside the range", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(60, [10, 9, 9]), grid: additiveGrid(2.5) });
    expect(a).toMatchObject({ kind: "hold", loadKg: 60, targetReps: 10 });
    expect(a?.headline).toBe(`Mantenha 60${S}kg · busque 10 reps`);
  });

  it("asks to complete the range when one set fell short", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(60, [9, 8, 7]), grid: additiveGrid(2.5) });
    expect(a).toMatchObject({ kind: "hold", loadKg: 60, targetReps: 8 });
    expect(a?.headline).toBe(`Mantenha 60${S}kg · complete 8 reps`);
  });

  it("steps back one load when most sets fell below the range (P18)", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(60, [8, 7, 6]), grid: additiveGrid(2.5) });
    expect(a).toMatchObject({ kind: "decrease", loadKg: 57.5 });
    expect(a?.headline).toMatch(new RegExp(`^↓ Volte para 57,5${S}kg · busque \\d+ reps$`));
    expect(a?.reason).toBe(`2 de 3 séries abaixo de 8 reps com 60${S}kg: um degrau abaixo e mais reps antes de subir de novo`);
  });

  it("defaults to double progression and to a 2,5 kg step", () => {
    const a = adviseNextLoad({ strategy: null, prescribed, sets: sets(40, [12, 12]), grid: additiveGrid(0) });
    expect(a?.loadKg).toBe(42.5);
  });

  it("doesn't mention RIR when it wasn't logged", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(60, [12, 12, 12], null), grid: additiveGrid(2.5) });
    expect(a?.reason).toBe("12 reps em todas as séries");
  });

  it("goes exactly one step up from an off-grid load (40,5 → 43)", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(40.5, [12, 12, 12]), grid: additiveGrid(2.5) });
    expect(a?.loadKg).toBe(43);
  });

  it("holds when a set at the top of the range was done with a lighter load", () => {
    const a = adviseNextLoad({
      strategy: "DOUBLE",
      prescribed,
      sets: [...sets(12, [12, 12]), { weightKg: 10, reps: 12, rir: 2 }],
      grid: additiveGrid(2.5),
    });
    expect(a).toMatchObject({ kind: "hold", loadKg: 12, targetReps: 8, rowLoadsKg: [12, 12, 12] });
    expect(a?.headline).toBe(`Use 12${S}kg em todas as séries`);
  });

  it("holds and names RIR as the blocker when reps hit the top but the effort was too close to failure", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: { repMin: 6, repMax: 8, rirTarget: 2 }, sets: sets(50, [8, 8], 1), grid: additiveGrid(2.5) });
    expect(a).toMatchObject({ kind: "hold", loadKg: 50, targetReps: 8 });
    expect(a?.headline).toBe(`Mantenha 50${S}kg · 8 reps com RIR 2`);
    expect(a?.reason).toContain("mas com RIR 1 (alvo 2)");
  });

  it("says nothing without a load or with a manual strategy", () => {
    expect(adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: [], grid: additiveGrid(2.5) })).toBeNull();
    expect(adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(0, [15, 15]), grid: additiveGrid(2.5) })).toBeNull();
    expect(adviseNextLoad({ strategy: "MANUAL", prescribed, sets: sets(60, [12, 12]), grid: additiveGrid(2.5) })).toBeNull();
  });

  it("an RIR-based hold explains the RIR gate, not a rep target (A-055)", () => {
    // avg RIR == target → rir-at-target-keep-load.
    const a = adviseNextLoad({
      strategy: "RIR_BASED",
      prescribed: { repMin: 5, repMax: 8, rirTarget: 2 },
      sets: [
        { weightKg: 100, reps: 8, rir: 2 },
        { weightKg: 100, reps: 8, rir: 2 },
        { weightKg: 100, reps: 8, rir: 2 },
        { weightKg: 100, reps: 8, rir: 2 },
      ],
      grid: additiveGrid(2.5),
    });
    expect(a?.kind).toBe("hold");
    expect(a?.reason).toBe("Suba a carga quando sobrar RIR 3+ em média (alvo 2)");
    expect(a?.reason).not.toContain("reps em todas");
  });

  it("a double-progression hold still asks for the rep ceiling (A-055 unchanged)", () => {
    const a = adviseNextLoad({
      strategy: "DOUBLE",
      prescribed: { repMin: 8, repMax: 12, rirTarget: 2 },
      sets: [
        { weightKg: 60, reps: 10, rir: 2 },
        { weightKg: 60, reps: 9, rir: 2 },
      ],
      grid: additiveGrid(2.5),
    });
    expect(a?.reason).toBe("Suba a carga quando fizer 12 reps em todas");
  });

  it("a LINEAR_LOAD uneven session routes to the uneven-loads advice (A-055)", () => {
    const a = adviseNextLoad({
      strategy: "LINEAR_LOAD",
      prescribed: { repMin: 5, repMax: 5, rirTarget: 2 },
      sets: [
        { weightKg: 100, reps: 5, rir: 2 },
        { weightKg: 100, reps: 5, rir: 2 },
        { weightKg: 97.5, reps: 5, rir: 2 },
      ],
      grid: additiveGrid(2.5),
    });
    expect(a?.kind).toBe("hold");
    expect(a?.headline).toBe(`Use 100${S}kg em todas as séries`);
    expect(a?.reason).toContain("todas as séries com");
    expect(a?.reason).not.toContain("abaixo de");
  });
});

describe("loadVerdict (is one load too heavy for the range?)", () => {
  it("most sets below needs two sets or more; one set alone counts only 2+ reps short", () => {
    expect(loadVerdict([9, 8, 7], 8, false).heavy).toBe(false);
    expect(loadVerdict([8, 7, 6], 8, false)).toMatchObject({ majority: true, heavy: true, below: 2, n: 3 });
    expect(loadVerdict([7], 8, false).heavy).toBe(false);
    expect(loadVerdict([5], 8, false)).toMatchObject({ majority: false, deep: true, heavy: true });
  });

  it("a set 2+ reps short counts only with the mean under the range too", () => {
    expect(loadVerdict([9, 8, 5], 8, false)).toMatchObject({ majority: false, deep: true, heavy: true, minReps: 5 });
    expect(loadVerdict([10, 8, 6], 8, false).heavy).toBe(false);
  });

  it("a hold's seconds use only the majority clause", () => {
    expect(loadVerdict([30, 25, 18], 20, true).heavy).toBe(false);
    expect(loadVerdict([18, 15, 12], 20, true)).toMatchObject({ majority: true, heavy: true });
  });
});

describe("adviseNextLoad with one load and sets below the range (P18)", () => {
  const range = { repMin: 8, repMax: 10, rirTarget: 2 };
  const dumbbells = loadGridFor("DUMBBELL", DEFAULT_GYM_LOADS);
  const stack = loadGridFor("STACK", DEFAULT_GYM_LOADS);
  const belt = loadGridFor("BODYWEIGHT", DEFAULT_GYM_LOADS);
  const advise = (w: number, reps: number[], grid = additiveGrid(2.5), prescribedRange = range) =>
    adviseNextLoad({ strategy: "DOUBLE", prescribed: prescribedRange, sets: sets(w, reps), grid });

  it("steps back after one set 2+ reps short, saying which set", () => {
    const a = advise(80, [9, 8, 5]);
    expect(a).toMatchObject({ kind: "decrease", loadKg: 77.5, targetReps: 9 });
    expect(a?.headline).toBe(`↓ Volte para 77,5${S}kg · busque 9 reps`);
    expect(a?.reason).toBe(
      `Uma série ficou em 5 reps com 80${S}kg, bem abaixo de 8: um degrau abaixo e mais reps antes de subir de novo`,
    );
    expect(a?.rowLoadsKg).toBeUndefined();
  });

  it("holds when the deep miss leaves the mean inside the range, or a set is only one rep short", () => {
    expect(advise(80, [10, 8, 6])).toMatchObject({ kind: "hold", loadKg: 80, headline: `Mantenha 80${S}kg · complete 8 reps` });
    expect(advise(80, [10, 9, 7])).toMatchObject({ kind: "hold", loadKg: 80, targetReps: 8 });
    expect(advise(80, [8, 7])).toMatchObject({ kind: "hold", loadKg: 80, targetReps: 8 });
  });

  it("judges a single set: one rep short holds, three short steps back", () => {
    expect(advise(80, [7])).toMatchObject({ kind: "hold", loadKg: 80 });
    expect(advise(80, [5])).toMatchObject({ kind: "decrease", loadKg: 77.5 });
  });

  it("one bad set never costs more than 10%; most sets below still step back on a coarse grid", () => {
    const wide = { repMin: 8, repMax: 12, rirTarget: 2 };
    expect(advise(16, [9, 8, 6], dumbbells, wide)).toMatchObject({ kind: "hold", loadKg: 16 });
    expect(advise(30, [9, 8, 6], dumbbells, wide)).toMatchObject({ kind: "decrease", loadKg: 28 });
    expect(advise(40, [9, 8, 5], stack, wide)).toMatchObject({ kind: "hold", loadKg: 40 });
    expect(advise(16, [8, 7, 6], dumbbells, wide)).toMatchObject({ kind: "decrease", loadKg: 14, targetReps: 12 });
  });

  it("steps a belt load back too, restarting at the bottom of the range", () => {
    const dips = { repMin: 6, repMax: 10, rirTarget: 2 };
    expect(advise(10, [5, 4, 4], belt, dips)).toMatchObject({ kind: "decrease", loadKg: 7.5, targetReps: 6 });
    // Nothing lighter than one plate but no plate at all: hold.
    expect(advise(2.5, [5, 4, 4], belt, dips)).toMatchObject({ kind: "hold", loadKg: 2.5, targetReps: 6 });
  });

  it("steps a loaded hold back when most holds fell short, restarting at the bottom", () => {
    const pinch = { repMin: 20, repMax: 30, rirTarget: 1 };
    const hold = (secs: number[]) =>
      adviseNextLoad({ strategy: "DOUBLE", prescribed: pinch, sets: sets(10, secs, null), grid: additiveGrid(2.5), timed: true });
    expect(hold([18, 15, 12])).toMatchObject({ kind: "decrease", loadKg: 7.5, targetReps: 20 });
    expect(hold([30, 25, 18])).toMatchObject({ kind: "hold", loadKg: 10, targetReps: 20 });
  });

  it("a linear program repeats a missed load (unchanged)", () => {
    const a = adviseNextLoad({
      strategy: "LINEAR_LOAD",
      prescribed: { repMin: 5, repMax: 5, rirTarget: 2 },
      sets: sets(100, [5, 5, 3]),
      grid: additiveGrid(2.5),
    });
    expect(a).toMatchObject({ kind: "hold", loadKg: 100, headline: `Mantenha 100${S}kg · complete 5 reps` });
  });
});

describe("adviseNextLoad after a session with different loads (P18)", () => {
  const range = { repMin: 8, repMax: 10, rirTarget: 2 };
  const done = (...pairs: [number, number][]) => pairs.map(([weightKg, reps]) => ({ weightKg, reps, rir: 2 }));
  const advise = (s: ReturnType<typeof done>, grid = additiveGrid(2.5), strategy: "DOUBLE" | "LINEAR_LOAD" = "DOUBLE") =>
    adviseNextLoad({ strategy, prescribed: range, sets: s, grid });

  it("a pyramid inside the range repeats each row's load and asks for a rep", () => {
    const a = advise(done([60, 10], [65, 9], [70, 8]));
    expect(a).toMatchObject({ kind: "hold", loadKg: 70, targetReps: 9, rowLoadsKg: [60, 65, 70] });
    expect(a?.headline).toBe("Repita as cargas · busque 9 reps");
    expect(a?.reason).toBe(`Quando fizer 10 reps em todas, use 70${S}kg em todas as séries`);
  });

  it("a top set one rep short keeps its load: complete the range", () => {
    const a = advise(done([60, 10], [65, 9], [70, 7]));
    expect(a).toMatchObject({ kind: "hold", loadKg: 70, targetReps: 8, rowLoadsKg: [60, 65, 70] });
    expect(a?.headline).toBe("Repita as cargas · complete 8 reps");
    expect(a?.reason).toBe("Alguma série ficou abaixo de 8 reps");
  });

  it("every set at the top evens out at the working load, from the bottom of the range", () => {
    const a = advise(done([60, 10], [65, 10], [70, 10]));
    expect(a).toMatchObject({ kind: "hold", loadKg: 70, targetReps: 8, rowLoadsKg: [70, 70, 70] });
    expect(a?.headline).toBe(`Use 70${S}kg em todas as séries`);
    expect(a?.reason).toBe(`Suba quando fizer 10 reps em todas as séries com 70${S}kg`);
  });

  it("every set at the top but past the RIR target repeats the loads first", () => {
    const s = [60, 65, 70].map((weightKg) => ({ weightKg, reps: 10, rir: 0 }));
    const a = advise(s);
    expect(a).toMatchObject({ kind: "hold", loadKg: 70, targetReps: 10, rowLoadsKg: [60, 65, 70] });
    expect(a?.headline).toBe("Repita as cargas · 10 reps com RIR 2");
    expect(a?.reason).toBe("Fez 10 reps em todas, mas com RIR 0 (alvo 2) — suba quando sobrarem mais reps");
  });

  it("a last set that missed goes back to the heaviest load that held", () => {
    const a = advise(done([60, 10], [70, 8], [80, 5]));
    expect(a).toMatchObject({ kind: "decrease", loadKg: 70, targetReps: 9, rowLoadsKg: [60, 70, 70] });
    expect(a?.headline).toBe(`↓ Volte para 70${S}kg · busque 9 reps`);
    expect(a?.reason).toBe(`Com 80${S}kg ficou abaixo de 8 reps: 70${S}kg e mais reps antes de subir de novo`);
  });

  it("a top set and lighter back-offs keep their own loads", () => {
    const a = adviseNextLoad({
      strategy: "DOUBLE",
      prescribed: { repMin: 6, repMax: 10, rirTarget: 2 },
      sets: done([80, 6], [70, 10], [70, 9]),
      grid: additiveGrid(2.5),
    });
    expect(a).toMatchObject({ kind: "hold", loadKg: 80, targetReps: 7, rowLoadsKg: [80, 70, 70] });
    expect(a?.headline).toBe("Repita as cargas · busque 7 reps");
  });

  it("a heavier outlier that missed is dropped; one that held is kept", () => {
    expect(advise(done([60, 10], [60, 10], [70, 6]))).toMatchObject({
      kind: "decrease",
      loadKg: 60,
      targetReps: 10,
      rowLoadsKg: [60, 60, 60],
    });
    expect(advise(done([60, 9], [60, 9], [65, 8]))).toMatchObject({
      kind: "hold",
      loadKg: 65,
      targetReps: 9,
      rowLoadsKg: [60, 60, 65],
      headline: "Repita as cargas · busque 9 reps",
    });
  });

  it("reads a cut after a missed set: back to the load the user cut to", () => {
    expect(advise(done([80, 8], [80, 5], [75, 8]))).toMatchObject({
      kind: "decrease",
      loadKg: 75,
      targetReps: 9,
      rowLoadsKg: [75, 75, 75],
    });
    // A near miss at 80 kg, or a deep one with the mean still in the range: 80 kg held.
    expect(advise(done([80, 8], [80, 7], [75, 8]))).toMatchObject({
      kind: "hold",
      loadKg: 80,
      rowLoadsKg: [80, 80, 75],
      headline: "Repita as cargas · complete 8 reps",
    });
    expect(advise(done([80, 10], [80, 6], [75, 8]))).toMatchObject({ kind: "hold", loadKg: 80, rowLoadsKg: [80, 80, 75] });
  });

  it("with no load that held: the lightest one if it was close, else one step under it", () => {
    expect(advise(done([60, 7], [65, 6], [70, 5]))).toMatchObject({
      kind: "decrease",
      loadKg: 60,
      targetReps: 8,
      rowLoadsKg: [60, 60, 60],
      headline: `↓ Volte para 60${S}kg · busque 8 reps`,
    });
    const a = advise(done([60, 6], [65, 5], [70, 4]));
    expect(a).toMatchObject({ kind: "decrease", loadKg: 57.5, targetReps: 8, rowLoadsKg: [57.5, 57.5, 57.5] });
    expect(a?.headline).toBe(`↓ Volte para 57,5${S}kg · busque 8 reps`);
    expect(a?.reason).toBe("Nenhuma carga ficou em 8+ reps: um degrau abaixo da mais leve em todas as séries");
    // Nothing lighter on the rack than the lightest dumbbell.
    const b = advise(done([1, 5], [2, 4]), loadGridFor("DUMBBELL", DEFAULT_GYM_LOADS));
    expect(b).toMatchObject({ kind: "hold", loadKg: 1, targetReps: 8, rowLoadsKg: [1, 1] });
    expect(b?.headline).toBe(`Use 1${S}kg em todas as séries`);
    expect(b?.reason).toBe("Nenhuma carga ficou em 8+ reps: fique na mais leve e complete a faixa");
  });

  it("moves along the dumbbell rack", () => {
    const dumbbells = loadGridFor("DUMBBELL", DEFAULT_GYM_LOADS);
    const wide = { repMin: 8, repMax: 12, rirTarget: 2 };
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: wide, sets: done([14, 10], [16, 8], [18, 6]), grid: dumbbells });
    expect(a).toMatchObject({ kind: "decrease", loadKg: 16, targetReps: 9, rowLoadsKg: [14, 16, 16] });
    const b = adviseNextLoad({ strategy: "DOUBLE", prescribed: wide, sets: done([12, 12], [14, 10], [16, 8]), grid: dumbbells });
    expect(b).toMatchObject({ kind: "hold", loadKg: 16, targetReps: 9, rowLoadsKg: [12, 14, 16] });
  });

  it("a linear ramp goes back to the load that held after a 2-rep miss, repeats after a 1-rep miss", () => {
    const five = { repMin: 5, repMax: 5, rirTarget: 2 };
    const ramp = (last: number) =>
      adviseNextLoad({ strategy: "LINEAR_LOAD", prescribed: five, sets: done([90, 5], [100, 5], [105, last]), grid: additiveGrid(2.5) });
    expect(ramp(3)).toMatchObject({ kind: "decrease", loadKg: 100, targetReps: 5, rowLoadsKg: [90, 100, 100] });
    expect(ramp(3)?.headline).toBe(`↓ Volte para 100${S}kg · busque 5 reps`);
    expect(ramp(4)).toMatchObject({ kind: "hold", loadKg: 105, targetReps: 5, rowLoadsKg: [90, 100, 105] });
    expect(ramp(4)?.headline).toBe("Repita as cargas · complete 5 reps");
  });

  it("an RIR-based pyramid evens out when easy, repeats at target or when hard, and needs every RIR", () => {
    const rirSets = (rirs: (number | null)[]) =>
      [60, 65, 70].map((weightKg, i) => ({ weightKg, reps: [10, 9, 8][i], rir: rirs[i] }));
    const advise = (rirs: (number | null)[]) =>
      adviseNextLoad({ strategy: "RIR_BASED", prescribed: range, sets: rirSets(rirs), grid: additiveGrid(2.5) });
    const easy = advise([4, 4, 3]);
    expect(easy).toMatchObject({ kind: "hold", loadKg: 70, targetReps: 8, rowLoadsKg: [70, 70, 70] });
    expect(easy?.headline).toBe(`Use 70${S}kg em todas as séries`);
    expect(easy?.reason).toBe("Sobrou RIR 3,7 (alvo 2): iguale as cargas antes de subir");
    const atTarget = advise([3, 2, 1]);
    expect(atTarget).toMatchObject({ kind: "hold", loadKg: 70, targetReps: 9, rowLoadsKg: [60, 65, 70] });
    expect(atTarget?.headline).toBe("Repita as cargas · busque 9 reps");
    expect(atTarget?.reason).toBe("Suba a carga quando sobrar RIR 3+ em média (alvo 2)");
    const hard = advise([1, 0, 0]);
    expect(hard).toMatchObject({ kind: "hold", loadKg: 70, targetReps: null, rowLoadsKg: [60, 65, 70] });
    expect(hard?.headline).toBe("Repita as cargas");
    expect(hard?.reason).toBe("RIR 0,3, abaixo do alvo 2");
    expect(advise([3, 2, null])).toBeNull();
  });

  it("never returns an increase, and sets rowLoadsKg only after different loads", () => {
    const uneven = [
      done([60, 10], [65, 10], [70, 10]),
      done([60, 12], [62.5, 12]),
      done([20, 10], [10, 12]),
    ];
    for (const s of uneven) expect(advise(s)?.kind).not.toBe("increase");
    for (const reps of [[10, 10, 10], [10, 9, 8], [8, 7, 6], [9, 8, 5]]) {
      expect(advise(done(...reps.map((r): [number, number] => [60, r])))?.rowLoadsKg).toBeUndefined();
    }
  });
});

describe("adviseNextLoad after different loads with 0 kg sets", () => {
  const belt = loadGridFor("BODYWEIGHT", DEFAULT_GYM_LOADS);
  const dips = { repMin: 6, repMax: 10, rirTarget: 2 };
  const done = (...pairs: [number, number][]) => pairs.map(([weightKg, reps]) => ({ weightKg, reps, rir: 2 }));

  it("with the body's own weight, no extra load is a load like any other", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: dips, sets: done([0, 12], [10, 8], [10, 7]), grid: belt });
    expect(a).toMatchObject({ kind: "hold", loadKg: 10, targetReps: 8, rowLoadsKg: [0, 10, 10] });
    const b = adviseNextLoad({ strategy: "DOUBLE", prescribed: dips, sets: done([5, 10], [10, 8], [15, 4]), grid: belt });
    expect(b).toMatchObject({ kind: "decrease", loadKg: 10, targetReps: 9, rowLoadsKg: [5, 10, 10] });
  });

  it("going back to no extra load never says '0 kg'", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: dips, sets: done([0, 12], [10, 3], [10, 3]), grid: belt });
    expect(a).toMatchObject({ kind: "decrease", loadKg: 0, targetReps: 10, rowLoadsKg: [0, 0, 0] });
    expect(a?.headline).toBe("↓ Sem carga extra · busque 10 reps");
    expect(a?.reason).toBe(`Com 10${S}kg ficou abaixo de 6 reps: sem carga extra e mais reps antes de voltar a ela`);
    expect(`${a?.headline} ${a?.reason}`).not.toMatch(/\b0\skg/);
  });

  it("nothing held down to no extra load: the ladder by name", () => {
    const grid = { kind: "BODYWEIGHT" } as Parameters<typeof adviseNextLoad>[0]["grid"];
    const range = { repMin: 8, repMax: 15, rirTarget: 2 };
    const a = adviseNextLoad({
      strategy: "DOUBLE",
      prescribed: range,
      sets: done([0, 4], [10, 3]),
      grid,
      rungs: { harder: null, easier: "Flexão com Joelhos no Chão" },
    });
    expect(a).toMatchObject({ kind: "decrease", loadKg: 0, headline: "↓ Passe para Flexão com Joelhos no Chão", rowLoadsKg: [0, 0] });
  });

  it("on a loaded grid a set logged at 0 kg is left out and its row gets the working load", () => {
    const a = adviseNextLoad({
      strategy: "DOUBLE",
      prescribed: { repMin: 8, repMax: 12, rirTarget: 2 },
      sets: done([60, 10], [60, 10], [0, 10]),
      grid: additiveGrid(2.5),
    });
    expect(a).toMatchObject({ kind: "hold", loadKg: 60, rowLoadsKg: [60, 60, 60] });
    expect(a?.rowLoadsKg).not.toContain(0);
  });
});

describe("adviseNextLoad on the gym's real loads (load-grid, P18)", () => {
  const gym = DEFAULT_GYM_LOADS;
  const dumbbells = loadGridFor("DUMBBELL", gym);
  const stack = loadGridFor("STACK", gym);
  const cable = loadGridFor("CABLE", gym);
  const bar = loadGridFor("BARBELL", gym);

  it("goes to the next dumbbell on the rack, never to a dumbbell that doesn't exist", () => {
    // 20 → 22 is +10%: 10 reps at RIR 2 still give ~6 at 22 kg, inside 6–10.
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: { repMin: 6, repMax: 10, rirTarget: 2 }, sets: sets(20, [10, 10, 10]), grid: dumbbells });
    expect(a).toMatchObject({ kind: "increase", loadKg: 22 });
    // Under 10 kg the rack goes 1 kg at a time.
    const b = adviseNextLoad({ strategy: "DOUBLE", prescribed: { repMin: 6, repMax: 10, rirTarget: 2 }, sets: sets(9, [10, 10]), grid: dumbbells });
    expect(b?.loadKg).toBe(10);
  });

  it("asks for more reps first when the next dumbbell is too big a jump for the range", () => {
    // 12 → 14 kg is +16,7%: from 12 reps at RIR 2 that's ~6 reps — below 8.
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(12, [12, 12, 12]), grid: dumbbells });
    expect(a).toMatchObject({ kind: "hold", loadKg: 12, targetReps: 15 });
    expect(a?.headline).toBe(`Mantenha 12${S}kg · busque 15 reps`);
    expect(a?.reason).toBe(`O próximo peso, 14${S}kg, é um salto de +16,7%: com 15 reps aqui você chega a 8+ lá`);
    // Once there, it goes up.
    const b = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(12, [15, 15, 15]), grid: dumbbells });
    expect(b).toMatchObject({ kind: "increase", loadKg: 14, targetReps: 8 });
  });

  it("says, inside the range, how many reps unlock a coarse jump", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(12, [10, 10, 9]), grid: dumbbells });
    expect(a).toMatchObject({ kind: "hold", loadKg: 12, targetReps: 10 });
    expect(a?.reason).toBe(`Suba para 14${S}kg quando fizer 15 reps em todas (salto de +16,7%)`);
    // A jump that fits keeps the plain wording (A-055).
    const b = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(60, [10, 9, 9]), grid: bar });
    expect(b?.reason).toBe("Suba a carga quando fizer 12 reps em todas");
  });

  it("moves a pin-loaded machine one plate of its stack at a time", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(60, [12, 12, 12]), grid: stack });
    expect(a).toMatchObject({ kind: "increase", loadKg: 65 });
    // A plate is +12,5% at 40 kg: one rep past the range first, then the plate.
    const b = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(40, [12, 12, 12]), grid: stack });
    expect(b).toMatchObject({ kind: "hold", loadKg: 40, targetReps: 13 });
    const c = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(40, [13, 13, 13]), grid: stack });
    expect(c).toMatchObject({ kind: "increase", loadKg: 45, targetReps: 8 });
  });

  it("stretches a lateral raise toward 30 reps before doubling a 5 kg cable stack, then jumps", () => {
    const lateral = { repMin: 12, repMax: 15, rirTarget: 2 };
    const cap = extendedRepCap(15, "shoulder-abduction");
    expect(cap).toBe(30);
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: lateral, sets: sets(5, [15, 15, 15]), grid: cable, repCap: cap });
    expect(a).toMatchObject({ kind: "hold", loadKg: 5, targetReps: 30 });
    expect(a?.reason).toBe(`O próximo peso, 10${S}kg, é um salto de +100%: estenda a faixa até 30 reps antes de subir`);
    const b = adviseNextLoad({ strategy: "DOUBLE", prescribed: lateral, sets: sets(5, [30, 30, 30]), grid: cable, repCap: cap });
    expect(b).toMatchObject({ kind: "increase", loadKg: 10 });
    expect(b?.reason).toBe(`Salto grande (+100%): se as reps caírem abaixo de 12, volte para 5${S}kg`);
  });

  it("brings a jump that broke the range back one plate (voador 40 → 50)", () => {
    const fly = { repMin: 10, repMax: 12, rirTarget: 2 };
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: fly, sets: sets(50, [9, 8, 7]), grid: stack });
    expect(a).toMatchObject({ kind: "decrease", loadKg: 45 });
    expect(a?.targetReps).toBeGreaterThanOrEqual(10);
    expect(a?.targetReps).toBeLessThanOrEqual(12);
  });

  it("puts a pair of the smallest plates on a bar", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(60, [12, 12, 12]), grid: bar });
    expect(a?.loadKg).toBe(65);
    const fine = loadGridFor("BARBELL", { ...gym, smallestPlateKg: 1 });
    expect(adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(60, [12, 12, 12]), grid: fine })?.loadKg).toBe(62);
  });

  it("an exercise's own step wins over the gym's", () => {
    const own = loadGridFor("STACK", gym, { stepKg: 10, source: "exercise" });
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: { repMin: 8, repMax: 15, rirTarget: 2 }, sets: sets(80, [15, 15]), grid: own });
    expect(a?.loadKg).toBe(90);
  });

  it("never suggests a load on equipment that doesn't move in kg — more reps instead", () => {
    const none = loadGridFor("NONE", gym);
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed, sets: sets(10, [12, 12]), grid: none });
    expect(a).toMatchObject({ kind: "hold", loadKg: 10, targetReps: 13 });
  });

  it("linear and RIR-based progressions also move along the grid, without stretching the range", () => {
    const a = adviseNextLoad({
      strategy: "LINEAR_LOAD",
      prescribed: { repMin: 5, repMax: 5, rirTarget: 2 },
      sets: sets(12, [5, 5, 5]),
      grid: dumbbells,
    });
    expect(a).toMatchObject({ kind: "increase", loadKg: 14 });
    const b = adviseNextLoad({
      strategy: "RIR_BASED",
      prescribed: { repMin: 6, repMax: 8, rirTarget: 2 },
      sets: sets(9, [8, 8], 4),
      grid: dumbbells,
    });
    expect(b).toMatchObject({ kind: "increase", loadKg: 10 });
  });
});

describe("adviseNextLoad with extra load on the body's own weight", () => {
  it("adds one plate to the belt without stretching the range (the body is most of the load)", () => {
    const belt = loadGridFor("BODYWEIGHT", DEFAULT_GYM_LOADS);
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: { repMin: 6, repMax: 10, rirTarget: 2 }, sets: sets(10, [10, 10, 10]), grid: belt });
    expect(a).toMatchObject({ kind: "increase", loadKg: 12.5 });
  });
});

describe("adviseNextLoad with the body as the only load", () => {
  const grid = { kind: "BODYWEIGHT" } as Parameters<typeof adviseNextLoad>[0]["grid"];
  const range = { repMin: 8, repMax: 15, rirTarget: 2 };
  const bw = (reps: number[], rir: number | null = 2) => reps.map((r) => ({ weightKg: 0, reps: r, rir }));
  const rungs = { harder: "Flexão Lenta", easier: "Flexão com Joelhos no Chão" };

  it("asks for one more rep inside the range and names the next variation", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: range, sets: bw([11, 10, 10]), grid, rungs });
    expect(a).toMatchObject({ kind: "hold", targetReps: 11, headline: "Busque 11 reps" });
    expect(a?.reason).toContain("Passe para Flexão Lenta quando fizer 15 reps em todas");
  });

  it("moves to the harder variation by name once every set reaches the top", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: range, sets: bw([15, 15, 16]), grid, rungs });
    expect(a).toMatchObject({ kind: "increase", targetReps: null, headline: "↑ Passe para Flexão Lenta" });
  });

  it("holds at the top when the sets were past the RIR target", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: range, sets: bw([15, 15, 15], 0), grid, rungs });
    expect(a).toMatchObject({ kind: "hold", targetReps: 15 });
    expect(a?.headline).toContain("Repita 15 reps");
  });

  it("moves up early when the sets stop far from failure", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: range, sets: bw([10, 10, 10], 6), grid, rungs });
    expect(a).toMatchObject({ kind: "increase", headline: "↑ Passe para Flexão Lenta" });
    expect(a?.reason).toContain("longe da falha");
  });

  it("steps down by name when most sets fall below the range", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: range, sets: bw([6, 5, 8]), grid, rungs });
    expect(a).toMatchObject({ kind: "decrease", targetReps: null, headline: "↓ Passe para Flexão com Joelhos no Chão" });
  });

  it("asks to complete the range when only one set fell short", () => {
    const a = adviseNextLoad({ strategy: "DOUBLE", prescribed: range, sets: bw([9, 8, 7]), grid, rungs });
    expect(a).toMatchObject({ kind: "hold", targetReps: 8, headline: "Complete 8 reps" });
  });

  it("still progresses with no ladder: more reps, never a variation it can't name", () => {
    const top = adviseNextLoad({ strategy: "DOUBLE", prescribed: range, sets: bw([15, 15, 15]), grid });
    expect(top).toMatchObject({ kind: "hold", targetReps: 16, headline: "Busque 16 reps" });
    const low = adviseNextLoad({ strategy: "DOUBLE", prescribed: range, sets: bw([5, 5, 5]), grid });
    expect(low).toMatchObject({ kind: "hold", targetReps: 8, headline: "Busque 8 reps" });
  });

  it("stays silent for a manual program (yoga, mobility) and with nothing done", () => {
    expect(adviseNextLoad({ strategy: "MANUAL", prescribed: range, sets: bw([10, 10]), grid, rungs })).toBeNull();
    expect(adviseNextLoad({ strategy: "DOUBLE", prescribed: range, sets: bw([0, 0]), grid, rungs })).toBeNull();
  });

  it("does not speak for a loaded exercise logged without a load", () => {
    expect(
      adviseNextLoad({ strategy: "DOUBLE", prescribed: range, sets: bw([10, 10]), grid: additiveGrid(2.5), rungs }),
    ).toBeNull();
  });

  it("treats extra load on a bodyweight move as a load, not as a ladder", () => {
    const a = adviseNextLoad({
      strategy: "DOUBLE",
      prescribed: range,
      sets: [{ weightKg: 5, reps: 15, rir: 2 }],
      grid,
      rungs,
    });
    expect(a?.headline ?? "").not.toContain("Passe para");
  });
});
