import { describe, expect, it } from "vitest";
import {
  gapLine,
  planBasis,
  reviewGaps,
  reviewMuscles,
  type DoneMuscle,
  type PlannedMuscle,
  type ReviewMuscle,
  type ReviewPlan,
  type ReviewWeek,
} from "./week-review";

const plan = (over: Partial<ReviewPlan> = {}): ReviewPlan => ({
  enrollmentId: "e1",
  startedMidWeek: false,
  rotates: false,
  spreads: false,
  gd: true,
  hasGuidance: true,
  muscles: [],
  ...over,
});
const week = (over: Partial<ReviewWeek> = {}): ReviewWeek => ({ enrollmentId: "e1", guidanceWeek: 5, ...over });

describe("planBasis", () => {
  it("no plan to compare with: no week or plan, another program, an entry week, a deload, a mid-week start", () => {
    expect(planBasis(null, plan())).toBe("none");
    expect(planBasis(week(), null)).toBe("none");
    expect(planBasis(week({ enrollmentId: "e2" }), plan())).toBe("none");
    expect(planBasis(week({ enrollmentId: null }), plan())).toBe("none");
    expect(planBasis(week({ neutral: true }), plan())).toBe("none");
    expect(planBasis(week({ deload: true }), plan())).toBe("none");
    expect(planBasis(week(), plan({ startedMidWeek: true }))).toBe("none");
  });

  it("a GD block compares from its week 3 on; weeks 1–2 (intro) and an unknown week flag only a skipped muscle", () => {
    expect(planBasis(week({ guidanceWeek: 3 }), plan())).toBe("plan");
    expect(planBasis(week({ guidanceWeek: 12 }), plan())).toBe("plan");
    expect(planBasis(week({ guidanceWeek: 1 }), plan())).toBe("zero-only");
    expect(planBasis(week({ guidanceWeek: 2 }), plan())).toBe("zero-only");
    expect(planBasis(week({ guidanceWeek: null }), plan())).toBe("zero-only");
    expect(planBasis(week({ guidanceWeek: undefined }), plan())).toBe("zero-only");
  });

  it("a program that rotates its days never compares, even a GD week 5", () => {
    expect(planBasis(week({ guidanceWeek: 5 }), plan({ rotates: true }))).toBe("zero-only");
    expect(planBasis(week({ guidanceWeek: 1 }), plan({ rotates: true, gd: false, hasGuidance: false }))).toBe("zero-only");
  });

  it("a program with more days than weekly workouts (4 days at 3×) is not judged by the week, so a day that didn't come round flags nothing", () => {
    const basis = planBasis(week({ guidanceWeek: 5 }), plan({ spreads: true }));
    expect(basis).toBe("none");
    // Calves are trained only on the day that didn't come round this week.
    const planned: PlannedMuscle[] = [
      { id: "chest", name: "Peitoral", direct: 6, fractional: 6 },
      { id: "calves", name: "Panturrilhas", direct: 3, fractional: 3 },
    ];
    const rows = reviewMuscles([{ id: "chest", name: "Peitoral", sets: 6, direct: 6 }], planned, basis);
    expect(rows.map((r) => r.id)).toEqual(["chest"]);
    expect(reviewGaps(rows)).toEqual([]);
  });

  it("other templates with weekly guidance (tapers cut sets in the note) flag only a skipped muscle", () => {
    expect(planBasis(week({ guidanceWeek: 6 }), plan({ gd: false }))).toBe("zero-only");
  });

  it("a program without weekly guidance compares from week 1: the set table is the whole plan", () => {
    expect(planBasis(week({ guidanceWeek: 1 }), plan({ gd: false, hasGuidance: false }))).toBe("plan");
  });
});

const done = (name: string, sets: number, direct = sets): DoneMuscle => ({ id: name, name, sets, direct });
const planned = (name: string, direct: number, fractional = direct): PlannedMuscle => ({ id: name, name, direct, fractional });
const one = (d: DoneMuscle[], p: PlannedMuscle[], basis: Parameters<typeof reviewMuscles>[2] = "plan") =>
  reviewMuscles(d, p, basis)[0];

describe("reviewMuscles", () => {
  it("under the plan: at least 2 sets and 20% short", () => {
    expect(one([done("Isquiotibiais", 6)], [planned("Isquiotibiais", 8)])).toMatchObject({ flag: "under", planned: 8 });
    expect(one([done("Isquiotibiais", 6.5)], [planned("Isquiotibiais", 8)])).toMatchObject({ flag: null, planned: 8 });
    expect(one([done("Peitoral", 15)], [planned("Peitoral", 20)]).flag).toBe("under");
    expect(one([done("Peitoral", 9)], [planned("Peitoral", 10)]).flag).toBe(null);
    // Gap 1.5 < 2: not under; 2.5 sets with direct work is still under 4.
    expect(one([done("Bíceps", 2.5)], [planned("Bíceps", 4)]).flag).toBe("low");
    // 2 short of 12 is under 20%.
    expect(one([done("Costas", 10)], [planned("Costas", 12)]).flag).toBe(null);
  });

  it("a muscle the program trains directly with no set at all is listed with 0 and flagged", () => {
    const rows = reviewMuscles([done("Peitoral", 10)], [planned("Peitoral", 10), planned("Isquiotibiais", 8)], "plan");
    expect(rows[0]).toEqual({ id: "Isquiotibiais", name: "Isquiotibiais", sets: 0, direct: 0, planned: 8, flag: "zero" });
    expect(rows).toHaveLength(2);
  });

  it("a muscle the program only assists is listed only with sets, and never flagged against the plan", () => {
    const assisted = planned("Tríceps", 0, 6);
    expect(reviewMuscles([], [assisted], "plan")).toEqual([]);
    expect(one([done("Tríceps", 1, 0)], [assisted])).toMatchObject({ flag: null, planned: null });
  });

  it("glutes with the hip thrust skipped: half credit from quad work only, under the plan", () => {
    expect(one([done("Glúteos", 4.5, 0)], [planned("Glúteos", 3, 7.5)])).toMatchObject({ flag: "under", planned: 7.5 });
  });

  it("low: with direct work in any basis; with only assisting sets only where the program trains it directly", () => {
    const assistOnly = [done("Glúteos", 2, 0)];
    const plannedDirect = [planned("Glúteos", 3, 3)];
    expect(one(assistOnly, plannedDirect, "zero-only").flag).toBe("low");
    expect(one(assistOnly, plannedDirect, "none").flag).toBe(null);
    for (const basis of ["plan", "zero-only", "none"] as const) {
      expect(one([done("Bíceps", 3)], [planned("Bíceps", 3)], basis).flag).toBe("low");
    }
  });

  it("high: over 28 direct sets", () => {
    expect(one([done("Quadríceps", 29)], [], "none").flag).toBe("high");
    expect(one([done("Quadríceps", 28)], [], "none").flag).toBe(null);
  });

  it("zero-only: no under flag and no planned number, but a skipped muscle is still flagged", () => {
    const rows = reviewMuscles([done("Isquiotibiais", 4)], [planned("Isquiotibiais", 8), planned("Glúteos", 4)], "zero-only");
    expect(rows).toEqual([
      { id: "Glúteos", name: "Glúteos", sets: 0, direct: 0, planned: null, flag: "zero" },
      { id: "Isquiotibiais", name: "Isquiotibiais", sets: 4, direct: 4, planned: null, flag: null },
    ]);
  });

  it("none: exactly the done rows, flagged as before (low only with direct work)", () => {
    const rows = reviewMuscles(
      [done("Quadríceps", 5), done("Peitoral", 3), done("Tríceps", 1.5, 0)],
      [planned("Isquiotibiais", 8)],
      "none",
    );
    expect(rows.map((r) => [r.name, r.flag, r.planned])).toEqual([
      ["Peitoral", "low", null],
      ["Quadríceps", null, null],
      ["Tríceps", null, null],
    ]);
  });

  it("orders zero, under by the share missing, low, high, then the rest by sets and pt-BR name", () => {
    const rows = reviewMuscles(
      [
        done("Quadríceps", 31),
        done("Peitoral", 10),
        done("Ombros", 10),
        done("Costas", 6),
        done("Isquiotibiais", 4),
        done("Bíceps", 3),
        done("Abdômen", 12),
      ],
      [
        planned("Costas", 8),
        planned("Isquiotibiais", 8),
        planned("Glúteos", 4),
        planned("Panturrilhas", 6),
        planned("Quadríceps", 31),
        planned("Abdômen", 12),
      ],
      "plan",
    );
    expect(rows.map((r) => `${r.name}:${r.flag}`)).toEqual([
      "Glúteos:zero",
      "Panturrilhas:zero",
      "Isquiotibiais:under",
      "Costas:under",
      "Bíceps:low",
      "Quadríceps:high",
      "Abdômen:null",
      "Ombros:null",
      "Peitoral:null",
    ]);
  });

  it("rounds the planned sets to half a set (A/B days at 3×)", () => {
    expect(one([done("Peitoral", 7.5)], [planned("Peitoral", 7.25, 7.25)]).planned).toBe(7.5);
  });

  it("drops no row", () => {
    const many = Array.from({ length: 16 }, (_, i) => done(`M${String(i).padStart(2, "0")}`, i + 1));
    expect(reviewMuscles(many, null, "none")).toHaveLength(16);
  });

  it("a full BAB week of an A/B plan at 3× is not under: the plan's 7.5 is a two-week average", () => {
    // linear-5x5: chest planned 5 sets × 1.5; a BAB week holds the bench once (5 sets).
    const basis = planBasis(week({ guidanceWeek: 4 }), plan({ rotates: true, gd: false, hasGuidance: false }));
    const row = one([done("Peitoral", 5)], [planned("Peitoral", 7.5)], basis);
    expect(row).toMatchObject({ flag: null, planned: null });
  });
});

describe("reviewGaps and gapLine", () => {
  const row = (name: string, sets: number, plannedSets: number | null, flag: ReviewMuscle["flag"]): ReviewMuscle => ({
    id: name,
    name,
    sets,
    direct: sets,
    planned: plannedSets,
    flag,
  });

  it("gaps are the zero and under rows", () => {
    const rows = [row("A", 0, 8, "zero"), row("B", 6, 8, "under"), row("C", 3, null, "low"), row("D", 30, null, "high")];
    expect(reviewGaps(rows).map((r) => r.name)).toEqual(["A", "B"]);
  });

  it("no gaps: no line", () => {
    expect(gapLine([], 0)).toBeNull();
    expect(gapLine([], 2)).toBeNull();
  });

  it("a week on target names up to three muscles", () => {
    expect(gapLine([row("Isquiotibiais", 6, 8, "under"), row("Glúteos", 0, 4, "zero")], 0)).toBe(
      "Abaixo do plano: Isquiotibiais 6 de 8 · Glúteos (nenhuma série)",
    );
    expect(gapLine([row("Glúteos", 5.5, 7.5, "under")], 0)).toBe("Abaixo do plano: Glúteos 5,5 de 7,5");
    // zero-only rows have no planned number.
    expect(gapLine([row("Glúteos", 0, null, "zero")], 0)).toBe("Abaixo do plano: Glúteos (nenhuma série)");
    const five = ["A", "B", "C", "D", "E"].map((n) => row(n, 0, 4, "zero"));
    expect(gapLine(five, 0)).toBe("Abaixo do plano: A (nenhuma série) · B (nenhuma série) · C (nenhuma série) · mais 2");
  });

  it("a week short of workouts counts the muscles instead of listing them", () => {
    const six = ["A", "B", "C", "D", "E", "F"].map((n) => row(n, 0, 4, "zero"));
    expect(gapLine(six, 2)).toBe("Abaixo do plano: 6 músculos (faltaram 2 treinos)");
    expect(gapLine(six.slice(0, 1), 1)).toBe("Abaixo do plano: 1 músculo (faltou 1 treino)");
  });
});
