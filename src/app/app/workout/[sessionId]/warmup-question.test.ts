import { describe, expect, it } from "vitest";
import { asksWarmup, warmupQuestionText } from "./warmup-question";

const base = { kg: 40 as number | null, referenceKg: 80, otherWorkingDone: false, bodyweight: false, timed: false };

describe("asksWarmup", () => {
  it("asks the reported case: 40 kg against 80 kg last time (50%, which the typo guard lets through)", () => {
    expect(asksWarmup(base)).toBe(true);
  });
  it("asks at exactly 60% and not above", () => {
    expect(asksWarmup({ ...base, kg: 48 })).toBe(true);
    expect(asksWarmup({ ...base, kg: 43.5, referenceKg: 72.5 })).toBe(true);
    expect(asksWarmup({ ...base, kg: 50 })).toBe(false);
  });
  it("does not ask without last time", () => {
    expect(asksWarmup({ ...base, referenceKg: 0 })).toBe(false);
  });
  it("does not ask once another working row is done today (back-off and drop sets)", () => {
    expect(asksWarmup({ ...base, otherWorkingDone: true })).toBe(false);
  });
  it("does not ask on bodyweight or timed exercises", () => {
    expect(asksWarmup({ ...base, bodyweight: true })).toBe(false);
    expect(asksWarmup({ ...base, timed: true })).toBe(false);
  });
  it("does not ask without a typed load", () => {
    expect(asksWarmup({ ...base, kg: null })).toBe(false);
    expect(asksWarmup({ ...base, kg: 0 })).toBe(false);
  });
});

describe("warmupQuestionText", () => {
  it("reads like the typo guard", () => {
    expect(warmupQuestionText(40, 80).replace(/ /g, " ")).toBe("40 kg? Último: 80 kg");
  });
});
