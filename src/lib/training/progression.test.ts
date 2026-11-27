import { describe, expect, it } from "vitest";
import { suggestProgression, type PerformedSet, type PrescribedSet } from "./progression";

const prescribed: PrescribedSet = { repMin: 8, repMax: 12, rirTarget: 2 };

function sets(...specs: Array<[number, number, number]>): PerformedSet[] {
  return specs.map(([weightKg, reps, rir]) => ({ weightKg, reps, rir }));
}

describe("suggestProgression — DOUBLE", () => {
  it("suggests a load increase when every set reaches the top of the rep range at target RIR", () => {
    const last = sets([60, 12, 2], [60, 12, 2], [60, 12, 2.5]);
    const result = suggestProgression("DOUBLE", prescribed, last, 2.5);
    expect(result.progressionAvailable).toBe(true);
    expect(result.suggestedLoadKg).toBe(62.5);
    expect(result.reasonKey).toBe("at-rep-range-ceiling-with-target-rir");
  });

  it("does not suggest progression when still within the rep range", () => {
    const last = sets([60, 9, 2], [60, 8, 2], [60, 8, 2]);
    const result = suggestProgression("DOUBLE", prescribed, last, 2.5);
    expect(result.progressionAvailable).toBe(false);
    expect(result.reasonKey).toBe("within-rep-range-add-reps");
  });

  it("flags incomplete sets when a working set falls below the rep minimum", () => {
    const last = sets([60, 6, 1], [60, 8, 2]);
    const result = suggestProgression("DOUBLE", prescribed, last, 2.5);
    expect(result.progressionAvailable).toBe(false);
    expect(result.reasonKey).toBe("incomplete-sets");
  });

  it("does not suggest progression when reps are at ceiling but RIR is far below target (near failure)", () => {
    const last = sets([60, 12, 0], [60, 12, 0]);
    const result = suggestProgression("DOUBLE", prescribed, last, 2.5);
    expect(result.progressionAvailable).toBe(false);
  });
});

describe("suggestProgression — LINEAR_LOAD", () => {
  it("suggests adding load when the prescription was met", () => {
    const last = sets([100, 5, 2], [100, 5, 2], [100, 5, 2]);
    const p: PrescribedSet = { repMin: 5, repMax: 5, rirTarget: 2 };
    const result = suggestProgression("LINEAR_LOAD", p, last, 2.5);
    expect(result.progressionAvailable).toBe(true);
    expect(result.suggestedLoadKg).toBe(102.5);
  });

  it("does not add load when a set missed the prescribed reps", () => {
    const last = sets([100, 3, 0], [100, 5, 2]);
    const p: PrescribedSet = { repMin: 5, repMax: 5, rirTarget: 2 };
    const result = suggestProgression("LINEAR_LOAD", p, last, 2.5);
    expect(result.progressionAvailable).toBe(false);
    expect(result.reasonKey).toBe("linear-missed-prescription");
  });

  it("linear with all reps hit but uneven loads is an uneven session, not a rep miss (A-055)", () => {
    const s = suggestProgression(
      "LINEAR_LOAD",
      { repMin: 5, repMax: 5, rirTarget: 2 },
      [
        { weightKg: 100, reps: 5, rir: 2 },
        { weightKg: 100, reps: 5, rir: 2 },
        { weightKg: 100, reps: 5, rir: 2 },
        { weightKg: 100, reps: 5, rir: 2 },
        { weightKg: 97.5, reps: 5, rir: 2 },
      ],
      2.5,
    );
    expect(s.reasonKey).toBe("uneven-loads");
    expect(s.progressionAvailable).toBe(false);
  });

  it("linear still flags a real rep miss (A-055 unchanged)", () => {
    const s = suggestProgression(
      "LINEAR_LOAD",
      { repMin: 5, repMax: 5, rirTarget: 2 },
      [
        { weightKg: 100, reps: 5, rir: 2 },
        { weightKg: 100, reps: 4, rir: 1 },
      ],
      2.5,
    );
    expect(s.reasonKey).toBe("linear-missed-prescription");
  });
});

describe("suggestProgression — RIR_BASED", () => {
  it("suggests more load when actual RIR is well above target (too easy)", () => {
    const last = sets([50, 10, 4], [50, 10, 4]);
    const p: PrescribedSet = { repMin: 8, repMax: 12, rirTarget: 2 };
    const result = suggestProgression("RIR_BASED", p, last, 2.5);
    expect(result.progressionAvailable).toBe(true);
  });

  it("keeps load when actual RIR is well below target (too hard)", () => {
    const last = sets([50, 10, 0], [50, 10, 0]);
    const p: PrescribedSet = { repMin: 8, repMax: 12, rirTarget: 2 };
    const result = suggestProgression("RIR_BASED", p, last, 2.5);
    expect(result.progressionAvailable).toBe(false);
    expect(result.reasonKey).toBe("rir-lower-than-target-keep-load");
  });
});

describe("suggestProgression — different loads in one session (P18)", () => {
  it("DOUBLE with a set below the range on another load is uneven, not incomplete", () => {
    const s = suggestProgression("DOUBLE", prescribed, sets([60, 10, 2], [70, 8, 2], [80, 5, 2]), 2.5);
    expect(s.reasonKey).toBe("uneven-loads");
    expect(s.progressionAvailable).toBe(false);
  });

  it("DOUBLE with every set inside the range on different loads is uneven, not 'add reps'", () => {
    expect(suggestProgression("DOUBLE", prescribed, sets([60, 10, 2], [65, 9, 2], [70, 8, 2]), 2.5).reasonKey).toBe(
      "uneven-loads",
    );
  });

  it("LINEAR with different loads and a miss is uneven, not a rep miss", () => {
    const p: PrescribedSet = { repMin: 5, repMax: 5, rirTarget: 2 };
    expect(suggestProgression("LINEAR_LOAD", p, sets([90, 5, 2], [100, 5, 2], [105, 3, 0]), 2.5).reasonKey).toBe(
      "uneven-loads",
    );
  });

  it("RIR_BASED with different loads is uneven and still reports the RIR", () => {
    const s = suggestProgression("RIR_BASED", prescribed, sets([60, 10, 4], [65, 9, 4], [70, 8, 3]), 2.5);
    expect(s.reasonKey).toBe("uneven-loads");
    expect(s.progressionAvailable).toBe(false);
    expect(s.reasonData).toEqual({ avgRir: 3.65, targetRir: 2 });
  });

  it("RIR_BASED with different loads and a set without RIR has no history to judge", () => {
    const last = [...sets([60, 10, 4], [65, 9, 4]), { weightKg: 70, reps: 8, rir: null }];
    expect(suggestProgression("RIR_BASED", prescribed, last, 2.5).reasonKey).toBe("no-history");
  });

  it("REPETITION with different loads is uneven", () => {
    expect(suggestProgression("REPETITION", prescribed, sets([60, 10, 2], [65, 10, 2]), 2.5).reasonKey).toBe("uneven-loads");
  });
});

describe("suggestProgression — MANUAL", () => {
  it("never suggests a load", () => {
    const last = sets([50, 10, 2]);
    const result = suggestProgression("MANUAL", prescribed, last, 2.5);
    expect(result.progressionAvailable).toBe(false);
    expect(result.reasonKey).toBe("manual-strategy");
  });
});

describe("suggestProgression — missing history", () => {
  it("handles an empty session gracefully", () => {
    const result = suggestProgression("DOUBLE", prescribed, [], 2.5);
    expect(result.progressionAvailable).toBe(false);
    expect(result.reasonKey).toBe("no-history");
  });
});
