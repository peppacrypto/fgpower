import { describe, expect, it } from "vitest";
import { WORKOUT_FIXTURES } from "./fixtures";
import { storyLayout, type WorkoutImageData } from "./workout-images";

/**
 * The story keeps everything inside Instagram's safe column (1420 px between
 * the top and bottom bars): storyLayout drops whole rows, never cuts one, and
 * its height must stay inside for any mix of name, caption, records and exercises.
 */
const SAFE_HEIGHT = 1420;
const base = WORKOUT_FIXTURES.full;
const exercise = (i: number) => ({ ...base.exercises[0], name: `Exercício ${i + 1}` });
const record = (i: number) => ({ ...base.records[0], name: `Recorde ${i + 1}` });

function data(o: { name: number; caption: number; milestone: boolean; records: number; exercises: number }): WorkoutImageData {
  return {
    ...base,
    workoutName: "Treino superior com ênfase em peito, ombros e tríceps".padEnd(o.name, " x").slice(0, o.name),
    caption: o.caption ? "Treino pesado hoje, mas saiu inteiro. ".repeat(4).slice(0, o.caption) : null,
    milestone: o.milestone,
    records: Array.from({ length: o.records }, (_, i) => record(i)),
    exercises: Array.from({ length: o.exercises }, (_, i) => exercise(i)),
  };
}

describe("storyLayout", () => {
  it("shows a short workout whole", () => {
    const l = storyLayout(data({ name: 18, caption: 0, milestone: false, records: 0, exercises: 4 }));
    expect(l.exercises).toBe(4);
    expect(l.more).toBe(0);
  });

  it("keeps a record and a few exercises when everything is long", () => {
    const l = storyLayout(data({ name: 60, caption: 120, milestone: true, records: 5, exercises: 12 }));
    expect(l.records).toBeGreaterThanOrEqual(1);
    expect(l.exercises).toBeGreaterThanOrEqual(1);
    expect(l.exercises).toBeLessThanOrEqual(6);
    expect(l.more).toBe(12 - l.exercises);
  });

  it("never runs past the safe column", () => {
    for (const name of [10, 30, 60])
      for (const caption of [0, 120])
        for (const milestone of [false, true])
          for (const records of [0, 1, 5])
            for (const exercises of [0, 1, 6, 15]) {
              const l = storyLayout(data({ name, caption, milestone, records, exercises }));
              expect(l.height, JSON.stringify({ name, caption, milestone, records, exercises })).toBeLessThanOrEqual(SAFE_HEIGHT);
            }
  });

  it("shows nothing it has no room or data for", () => {
    const l = storyLayout(data({ name: 30, caption: 0, milestone: false, records: 0, exercises: 0 }));
    expect(l.records).toBe(0);
    expect(l.exercises).toBe(0);
  });
});
