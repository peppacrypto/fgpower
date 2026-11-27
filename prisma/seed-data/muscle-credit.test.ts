import { readFile } from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * P02, the muscle credit map (docs/PROGRAMMING_RULES.md §1): squats, leg
 * presses, lunges and split squats, hip thrusts and glute bridges give the
 * hamstrings no growth credit, so they never hold a SECONDARY hamstrings tag.
 * prisma/seed.ts recreates each exercise's ExerciseMuscle rows from this file,
 * and every volume count (Today's review, the program analysis, the builder
 * strip, Progress) reads those rows.
 */

const DIR = path.join(process.cwd(), "prisma", "seed-data");

interface CatalogExercise {
  slug: string;
  movementPattern: string | null;
  primaryMuscles: string[];
  secondaryMuscles: string[];
}

const THRUSTS_AND_BRIDGES = [
  "barbell-glute-bridge",
  "barbell-hip-thrust",
  "butt-lift-bridge",
  "hip-lift-with-band",
  "physioball-hip-bridge",
  "single-leg-glute-bridge",
  "sofa-hip-thrust",
  "single-leg-sofa-hip-thrust",
];

describe("P02 muscle credit: no hamstring credit on squat patterns and hip thrusts", () => {
  let catalog: CatalogExercise[];
  let bySlug: Map<string, CatalogExercise>;
  beforeAll(async () => {
    catalog = JSON.parse(await readFile(path.join(DIR, "exercises.generated.json"), "utf8")) as CatalogExercise[];
    bySlug = new Map(catalog.map((e) => [e.slug, e]));
  });
  const get = (slug: string) => {
    const e = bySlug.get(slug);
    if (!e) throw new Error(`missing exercise ${slug}`);
    return e;
  };

  it("no squat or lunge pattern exercise credits the hamstrings as a secondary mover", () => {
    const offenders = catalog
      .filter((e) => (e.movementPattern === "squat" || e.movementPattern === "lunge") && e.secondaryMuscles.includes("hamstrings"))
      .map((e) => e.slug);
    expect(offenders).toEqual([]);
  });

  it("hip thrusts and glute bridges neither", () => {
    for (const slug of THRUSTS_AND_BRIDGES) expect(get(slug).secondaryMuscles, slug).not.toContain("hamstrings");
  });

  it("the squats keep quadriceps primary and glutes secondary", () => {
    for (const slug of ["leg-press", "hack-squat", "barbell-squat"]) {
      expect(get(slug).primaryMuscles, slug).toEqual(["quadriceps"]);
      expect(get(slug).secondaryMuscles, slug).toContain("glutes");
    }
    expect(get("barbell-hip-thrust").primaryMuscles).toEqual(["glutes"]);
  });

  it("hinges keep their hamstring credit", () => {
    expect(get("romanian-deadlift").primaryMuscles).toContain("hamstrings");
    expect(get("stiff-legged-barbell-deadlift").primaryMuscles).toContain("hamstrings");
    expect(get("barbell-deadlift").secondaryMuscles).toContain("hamstrings");
  });

  it("a catalog rebuild keeps the hand-fixed muscles", async () => {
    const src = await readFile(path.join(process.cwd(), "scripts", "build-exercise-catalog.mjs"), "utf8");
    const fields = src.match(/const HAND_FIXED_FIELDS = \[([^\]]*)\]/)?.[1] ?? "";
    expect(fields).toContain('"primaryMuscles"');
    expect(fields).toContain('"secondaryMuscles"');
  });
});
