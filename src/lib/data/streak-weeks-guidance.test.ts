import { describe, expect, it } from "vitest";
import { streakWeeksFrom, type StreakEnrollment, type StreakSession } from "./streak-weeks";

/**
 * guidanceWeek: the program week whose guidance judged a streak row, read by
 * Today's weekly review (lib/training/week-review planBasis) to know whether
 * last week was a GD block's intro week.
 */

// São Paulo is UTC−3: 15:00Z is midday there. 2026-09-28 is a Monday.
const at = (iso: string) => new Date(`${iso}T15:00:00Z`);
const addDays = (iso: string, n: number) => new Date(at(iso).getTime() + n * 86_400_000);

const days = ["A", "B", "C"].map((name, i) => ({ id: `d${i}`, dayIndex: i, name: `Sessão ${name}`, exerciseCount: 5 }));
const enrollment = (startedAt: Date): StreakEnrollment => ({
  id: "e1",
  startedAt,
  endedAt: null,
  program: { daysPerWeek: 3, durationWeeks: 8, weeklyGuidance: [], templateSlug: null, days },
});
const session = (finishedAt: Date, day: number, programWeek: number, enrollmentId: string | null = "e1"): StreakSession => ({
  finishedAt,
  enrollmentId,
  programDayId: enrollmentId ? `d${day}` : null,
  programDayIndex: enrollmentId ? day : null,
  name: `Sessão ${"ABC"[day]}`,
  programWeek: enrollmentId ? programWeek : null,
});
const fullWeek = (monday: string, week: number) => [0, 1, 2].map((d) => session(addDays(monday, d * 2), d, week));

describe("streak rows carry the program week their guidance came from", () => {
  it("a week trained at program week 3 reads guidance week 3", () => {
    const sessions = [...fullWeek("2026-09-07", 1), ...fullWeek("2026-09-14", 2), ...fullWeek("2026-09-21", 3)];
    const { weeks } = streakWeeksFrom({ sessions, enrollments: [enrollment(at("2026-09-07"))], profileDaysPerWeek: 3, now: at("2026-09-29") });
    expect(weeks.map((w) => w.guidanceWeek)).toEqual([1, 2, 3]);
  });

  it("after a trained Thursday–Sunday entry week, both the entry week and the next one read week 1", () => {
    // Activated Thursday 10 Sep and trained on Saturday: that workout moved the counter to week 2 next week.
    const sessions = [session(at("2026-09-12"), 0, 1), ...fullWeek("2026-09-14", 2), ...fullWeek("2026-09-21", 3)];
    const { weeks } = streakWeeksFrom({ sessions, enrollments: [enrollment(at("2026-09-10"))], profileDaysPerWeek: 3, now: at("2026-09-29") });
    expect(weeks.map((w) => [w.neutral, w.guidanceWeek])).toEqual([
      [true, 1],
      [false, 1],
      [false, 2],
    ]);
  });

  it("a week without an enrollment has no guidance week", () => {
    const sessions = [session(at("2026-09-21"), 0, 0, null)];
    const { weeks } = streakWeeksFrom({ sessions, enrollments: [], profileDaysPerWeek: 3, now: at("2026-09-29") });
    expect(weeks[0].enrollmentId).toBeNull();
    expect(weeks[0].guidanceWeek).toBeUndefined();
  });
});
