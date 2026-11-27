import { describe, expect, it } from "vitest";
import { isMarkedWarmup, planKindChange } from "./set-kind";
import { planRows, type PlanSet } from "./set-plan";

let seq = 0;
function set(setNumber: number, over: Partial<PlanSet> = {}): PlanSet {
  return {
    id: over.id ?? `s${setNumber}-${++seq}`,
    setNumber,
    setType: "WORKING",
    isExtra: false,
    isCompleted: false,
    weightKg: null,
    reps: null,
    ...over,
  };
}
const done = (kg: number, reps: number): Partial<PlanSet> => ({ isCompleted: true, weightKg: kg, reps });

describe("isMarkedWarmup", () => {
  it("tells a user-marked warm-up from the program's ramp rows by number", () => {
    expect(isMarkedWarmup({ setType: "WARMUP", setNumber: 1 }, 2)).toBe(false);
    expect(isMarkedWarmup({ setType: "WARMUP", setNumber: 2 }, 2)).toBe(false);
    expect(isMarkedWarmup({ setType: "WARMUP", setNumber: 3 }, 2)).toBe(true);
    expect(isMarkedWarmup({ setType: "WARMUP", setNumber: 1 }, 0)).toBe(true);
  });
  it("is false for a row that counts", () => {
    expect(isMarkedWarmup({ setType: "WORKING", setNumber: 5 }, 0)).toBe(false);
    expect(isMarkedWarmup({ setType: "FAILURE", setNumber: 5 }, 0)).toBe(false);
  });
  it("clamps warmupSets like session start (at most 20 program warm-ups, never negative)", () => {
    expect(isMarkedWarmup({ setType: "WARMUP", setNumber: 21 }, 25)).toBe(true);
    expect(isMarkedWarmup({ setType: "WARMUP", setNumber: 20 }, 25)).toBe(false);
    expect(isMarkedWarmup({ setType: "WARMUP", setNumber: 1 }, -3)).toBe(true);
  });
});

const log3 = { prescribedSets: 3, warmupSets: 0 };

describe("planKindChange: mark", () => {
  it("a prescribed row with no extra, live: becomes WARMUP and an empty row is created after the last", () => {
    const sets = [set(1, { id: "a", ...done(40, 10) }), set(2, { id: "b" }), set(3, { id: "c" })];
    expect(planKindChange(sets, log3, "a", true, { fill: true })).toEqual({
      changed: true,
      updates: [{ id: "a", setType: "WARMUP" }],
      createSetNumber: 4,
      removeId: null,
    });
  });
  it("without fill (finished workout) nothing is created and it does not fail", () => {
    const sets = [set(1, { id: "a", ...done(40, 10) }), set(2, { id: "b" }), set(3, { id: "c" })];
    const r = planKindChange(sets, log3, "a", true, { fill: false });
    expect(r.invalid).toBeUndefined();
    expect(r.changed).toBe(true);
    expect(r.createSetNumber).toBeNull();
    expect(r.updates).toEqual([{ id: "a", setType: "WARMUP" }]);
  });
  it("promotes an extra with data before a lower-numbered empty one, and creates nothing", () => {
    const sets = [
      set(1, { id: "a", ...done(40, 10) }),
      set(2, { id: "b" }),
      set(3, { id: "c" }),
      set(4, { id: "e1", isExtra: true }),
      set(5, { id: "e2", isExtra: true, ...done(80, 8) }),
    ];
    const r = planKindChange(sets, log3, "a", true, { fill: true });
    expect(r.updates).toEqual([{ id: "a", setType: "WARMUP" }, { id: "e2", isExtra: false }]);
    expect(r.createSetNumber).toBeNull();
  });
  it("with only empty extras the lowest-numbered one is promoted", () => {
    const sets = [set(1, { id: "a" }), set(2, { id: "b" }), set(3, { id: "c" }), set(5, { id: "e2", isExtra: true }), set(4, { id: "e1", isExtra: true })];
    const r = planKindChange(sets, log3, "a", true, { fill: true });
    expect(r.updates).toEqual([{ id: "a", setType: "WARMUP" }, { id: "e1", isExtra: false }]);
    expect(r.createSetNumber).toBeNull();
  });
  it("never promotes an extra that is itself a marked warm-up", () => {
    const sets = [set(1, { id: "a" }), set(2, { id: "b" }), set(3, { id: "c" }), set(4, { id: "e1", isExtra: true, setType: "WARMUP" })];
    const r = planKindChange(sets, log3, "a", true, { fill: true });
    expect(r.updates).toEqual([{ id: "a", setType: "WARMUP" }]);
    expect(r.createSetNumber).toBe(5);
  });
  it("marking an extra moves no slot and keeps isExtra", () => {
    const sets = [set(1), set(2), set(3), set(4, { id: "e1", isExtra: true, ...done(40, 10) })];
    expect(planKindChange(sets, log3, "e1", true, { fill: true })).toEqual({
      changed: true,
      updates: [{ id: "e1", setType: "WARMUP" }],
      createSetNumber: null,
      removeId: null,
    });
  });
  it("a row already WARMUP is a no-op (replay)", () => {
    const sets = [set(1, { id: "a", setType: "WARMUP" }), set(2), set(3), set(4)];
    expect(planKindChange(sets, log3, "a", true, { fill: true })).toEqual({ changed: false, updates: [], createSetNumber: null, removeId: null });
  });
  it("an unknown row is invalid", () => {
    expect(planKindChange([set(1)], log3, "nope", true, { fill: true }).invalid).toBe(true);
  });
  it("at the 60-row cap nothing is created", () => {
    const sets = Array.from({ length: 60 }, (_, i) => set(i + 1, { id: `r${i + 1}` }));
    const r = planKindChange(sets, { prescribedSets: 60, warmupSets: 0 }, "r1", true, { fill: true });
    expect(r.changed).toBe(true);
    expect(r.createSetNumber).toBeNull();
  });
  it("creates after the highest number even with program warm-ups first", () => {
    const sets = [set(1, { setType: "WARMUP" }), set(2, { setType: "WARMUP" }), set(3, { id: "a" }), set(4), set(5)];
    expect(planKindChange(sets, { prescribedSets: 3, warmupSets: 2 }, "a", true, { fill: true }).createSetNumber).toBe(6);
  });
});

describe("planKindChange: unmark", () => {
  it("a program warm-up is invalid", () => {
    const sets = [set(1, { id: "w", setType: "WARMUP" }), set(2), set(3), set(4)];
    expect(planKindChange(sets, { prescribedSets: 3, warmupSets: 1 }, "w", false, { fill: true }).invalid).toBe(true);
  });
  it("a WORKING row is a no-op", () => {
    const sets = [set(1, { id: "a" }), set(2), set(3)];
    expect(planKindChange(sets, log3, "a", false, { fill: true })).toEqual({ changed: false, updates: [], createSetNumber: null, removeId: null });
  });
  it("an unknown row is invalid", () => {
    expect(planKindChange([set(1)], log3, "nope", false, { fill: true }).invalid).toBe(true);
  });
  it("deletes the empty replacement", () => {
    const sets = [set(1, { id: "a", setType: "WARMUP", ...done(40, 10) }), set(2, done(80, 8)), set(3), set(4, { id: "r" })];
    expect(planKindChange(sets, log3, "a", false, { fill: true })).toEqual({
      changed: true,
      updates: [{ id: "a", setType: "WORKING" }],
      createSetNumber: null,
      removeId: "r",
    });
  });
  it("picks the highest-numbered empty row as the replacement", () => {
    const sets = [set(1, { id: "a", setType: "WARMUP" }), set(2, { id: "b" }), set(3, { id: "c" }), set(4, { id: "r" })];
    expect(planKindChange(sets, log3, "a", false, { fill: true }).removeId).toBe("r");
  });
  it("an empty replacement in keep (values not sent yet) is demoted to extra instead", () => {
    const sets = [set(1, { id: "a", setType: "WARMUP" }), set(2, done(80, 8)), set(3, done(80, 8)), set(4, { id: "r" })];
    const r = planKindChange(sets, log3, "a", false, { fill: true, keep: new Set(["r"]) });
    expect(r.removeId).toBeNull();
    expect(r.updates).toEqual([{ id: "a", setType: "WORKING" }, { id: "r", isExtra: true }]);
  });
  it("with the replacement filled, the highest-numbered prescribed row becomes an extra", () => {
    const sets = [set(1, { id: "a", setType: "WARMUP" }), set(2, done(80, 8)), set(3, done(80, 8)), set(4, { id: "r", weightKg: 80 })];
    const r = planKindChange(sets, log3, "a", false, { fill: true });
    expect(r.removeId).toBeNull();
    expect(r.updates).toEqual([{ id: "a", setType: "WORKING" }, { id: "r", isExtra: true }]);
  });
  it("when the unmarked row is itself the highest-numbered, it returns as an extra", () => {
    const sets = [set(1, done(80, 8)), set(2, done(80, 8)), set(3, done(80, 8)), set(4, { id: "a", setType: "WARMUP", ...done(40, 10) })];
    const r = planKindChange(sets, log3, "a", false, { fill: true });
    expect(r.updates).toEqual([{ id: "a", setType: "WORKING", isExtra: true }]);
    expect(r.removeId).toBeNull();
  });
  it("a row that was an extra before being marked returns as an extra with no slot change", () => {
    const sets = [set(1), set(2), set(3), set(4, { id: "e", isExtra: true, setType: "WARMUP" })];
    expect(planKindChange(sets, log3, "e", false, { fill: true })).toEqual({
      changed: true,
      updates: [{ id: "e", setType: "WORKING" }],
      createSetNumber: null,
      removeId: null,
    });
  });
  it("within the prescription (marked in the edit, no replacement) nothing else moves", () => {
    const sets = [set(1, { id: "a", setType: "WARMUP", ...done(40, 10) }), set(2, done(80, 8)), set(3, done(80, 8))];
    expect(planKindChange(sets, log3, "a", false, { fill: false })).toEqual({
      changed: true,
      updates: [{ id: "a", setType: "WORKING" }],
      createSetNumber: null,
      removeId: null,
    });
  });
});

describe("planRows with a marked row", () => {
  it("lands in warm-ups after the program ones and the prescribed ordinals renumber", () => {
    const sets = [
      set(1, { id: "w1", setType: "WARMUP" }),
      set(2, { id: "m", setType: "WARMUP" }),
      set(3, { id: "b" }),
      set(4, { id: "c" }),
      set(5, { id: "d" }),
    ];
    const plan = planRows(sets);
    expect(plan.warmups.map((r) => r.set.id)).toEqual(["w1", "m"]);
    expect(plan.prescribed.map((r) => [r.set.id, r.ordinal])).toEqual([
      ["b", 1],
      ["c", 2],
      ["d", 3],
    ]);
    expect(plan.warmups.filter((r) => isMarkedWarmup(r.set, 1)).map((r) => r.set.id)).toEqual(["m"]);
  });
});
