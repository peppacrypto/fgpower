import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";

/**
 * "Marcar como aquecimento" and its undo, against the real local Postgres: a
 * warm-up typed in a working row stops being a record, stops counting in the
 * totals and in last time, and its prescribed slot goes to an extra or a new
 * empty row — live (setSetWarmup) and in the 24-hour edit
 * (editFinishedWorkout), where nothing empty is created.
 */

const RUN_ID = `setkind-${Date.now()}`;
const USER_ID = `${RUN_ID}-u`;
const auth = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/auth/require-user", () => ({
  requireUserOrThrow: async () => ({ id: auth.userId }),
  getCurrentSession: async () => ({ user: { id: auth.userId } }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
class Redirected extends Error {
  constructor(public url: string) {
    super(`REDIRECT ${url}`);
  }
}
vi.mock("next/navigation", () => ({
  RedirectType: { replace: "replace", push: "push" },
  redirect: (url: string) => {
    throw new Redirected(url);
  },
}));

const actions = await import("./workouts");
const { getPreviousPerformances } = await import("@/lib/data/workout-session");

let exerciseIds: string[];
let dayId: string;

async function redirectOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof Redirected) return err.url;
    throw err;
  }
  throw new Error("expected a redirect");
}

async function start() {
  const url = await redirectOf(actions.startAdHocWorkoutSession(dayId));
  return url.split("/")[3].split("?")[0];
}

/** Exercise `n`'s rows of a session, by setNumber. */
async function rowsOf(sessionId: string, n = 0) {
  return prisma.setLog.findMany({
    where: { sessionId, exerciseId: exerciseIds[n] },
    orderBy: { setNumber: "asc" },
    select: { id: true, setNumber: true, setType: true, isExtra: true, isCompleted: true, weightKg: true, reps: true },
  });
}

async function log(setLogId: string, weightKg: number, reps: number, done: boolean | null = true) {
  const [r] = (await actions.syncSets([{ setLogId, weightKg, reps, rir: null, done }])).results;
  expect(r.ok).toBe(true);
}

async function finish(sessionId: string) {
  expect(await redirectOf(actions.finishWorkoutSession(sessionId))).toBe(`/app/workout/${sessionId}/summary`);
}

async function repRecordsAt(sessionId: string, weightKg: number) {
  return prisma.exercisePersonalRecord.count({ where: { sessionId, kind: "MAX_REPS_AT_WEIGHT", weightKg } });
}

async function totals(sessionId: string) {
  return prisma.workoutSession.findUniqueOrThrow({
    where: { id: sessionId },
    select: { totalVolumeKg: true, totalWorkingSets: true, totalReps: true },
  });
}

const shape = (rows: Awaited<ReturnType<typeof rowsOf>>) =>
  rows.map((r) => `${r.setNumber}:${r.setType === "WARMUP" ? "W" : r.isExtra ? "E" : "P"}${r.isCompleted ? "✓" : ""}`);

beforeAll(async () => {
  auth.userId = USER_ID;
  await prisma.user.create({ data: { id: USER_ID, name: USER_ID, email: `${USER_ID}@fgpower.test`, emailVerified: true } });
  await prisma.profile.create({ data: { userId: USER_ID, displayName: "Teste", onboardingCompletedAt: new Date() } });
  exerciseIds = (
    await prisma.exercise.findMany({
      where: { isPublished: true, equipment: { category: "FREE_WEIGHT" } },
      select: { id: true },
      take: 2,
      orderBy: { slug: "asc" },
    })
  ).map((e) => e.id);
  const program = await prisma.userProgram.create({
    data: {
      userId: USER_ID,
      name: "Aquecimento",
      status: "ACTIVE",
      daysPerWeek: 1,
      days: {
        create: [
          {
            dayIndex: 0,
            name: "Dia A",
            exercises: {
              create: [
                { exerciseId: exerciseIds[0], sortOrder: 0, sets: 3 },
                // One program warm-up row (setNumber 1) before its three working rows.
                { exerciseId: exerciseIds[1], sortOrder: 1, sets: 3, warmupSets: 1 },
              ],
            },
          },
        ],
      },
    },
    include: { days: true },
  });
  dayId = program.days[0].id;
  await prisma.programEnrollment.create({
    data: { userId: USER_ID, programId: program.id, status: "ACTIVE", currentWeek: 1, nextDayIndex: 0, programSnapshot: {} },
  });
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: USER_ID } });
  await prisma.$disconnect();
});

describe("setSetWarmup in a workout in progress", () => {
  let session: string;

  beforeAll(async () => {
    session = await start();
  });

  it("marks a prescribed row and creates exactly one empty working row in its place; a replay changes nothing", async () => {
    const [r1] = await rowsOf(session);
    await log(r1.id, 40, 10);
    expect(await actions.setSetWarmup(r1.id, true)).toEqual({ ok: true });
    let rows = await rowsOf(session);
    expect(shape(rows)).toEqual(["1:W✓", "2:P", "3:P", "4:P"]);
    expect(rows[0]).toMatchObject({ weightKg: 40, reps: 10, isExtra: false });
    expect(rows[3]).toMatchObject({ weightKg: null, reps: null, isCompleted: false });

    expect(await actions.setSetWarmup(r1.id, true)).toEqual({ ok: true });
    rows = await rowsOf(session);
    expect(shape(rows)).toEqual(["1:W✓", "2:P", "3:P", "4:P"]);
  });

  it("a set write before and after leaves the kind alone", async () => {
    const [r1] = await rowsOf(session);
    await log(r1.id, 42.5, 10);
    expect((await prisma.setLog.findUniqueOrThrow({ where: { id: r1.id } })).setType).toBe("WARMUP");
  });

  it("unmarking deletes the empty replacement", async () => {
    const [r1] = await rowsOf(session);
    expect(await actions.setSetWarmup(r1.id, false)).toEqual({ ok: true });
    expect(shape(await rowsOf(session))).toEqual(["1:P✓", "2:P", "3:P"]);
    // A replay of the undo changes nothing either.
    expect(await actions.setSetWarmup(r1.id, false)).toEqual({ ok: true });
    expect(shape(await rowsOf(session))).toEqual(["1:P✓", "2:P", "3:P"]);
  });

  it("unmarking never deletes a row listed in keepIds (values not sent yet)", async () => {
    const [r1] = await rowsOf(session);
    await actions.setSetWarmup(r1.id, true);
    const replacement = (await rowsOf(session))[3];
    expect(await actions.setSetWarmup(r1.id, false, [replacement.id])).toEqual({ ok: true });
    // The other untouched row goes instead.
    expect(shape(await rowsOf(session))).toEqual(["1:P✓", "2:P", "4:P"]);
    // With no other empty row, a kept one becomes an extra.
    await log((await rowsOf(session))[1].id, 80, 8);
    await actions.setSetWarmup(r1.id, true);
    const fresh = (await rowsOf(session))[3];
    expect(fresh.setNumber).toBe(5);
    expect(await actions.setSetWarmup(r1.id, false, [replacement.id, fresh.id])).toEqual({ ok: true });
    expect(shape(await rowsOf(session))).toEqual(["1:P✓", "2:P✓", "4:P", "5:E"]);
    // Back to three plain rows for what follows: drop the extra, empty row 2.
    expect(await actions.removeSet(fresh.id)).toEqual({ ok: true });
    await actions.syncSets([{ setLogId: (await rowsOf(session))[1].id, weightKg: null, reps: null, rir: null, done: false }]);
    expect(shape(await rowsOf(session))).toEqual(["1:P✓", "2:P", "4:P"]);
  });

  it("marking promotes an extra with data before a lower-numbered empty one, and creates no row", async () => {
    const exerciseLogId = (await prisma.setLog.findFirstOrThrow({ where: { sessionId: session, exerciseId: exerciseIds[0] } }))
      .exerciseLogId;
    expect(await actions.addExtraSet(exerciseLogId)).toEqual({ ok: true });
    expect(await actions.addExtraSet(exerciseLogId)).toEqual({ ok: true });
    const filledExtra = (await rowsOf(session))[4];
    await log(filledExtra.id, 80, 8);
    const [r1] = await rowsOf(session);
    expect(await actions.setSetWarmup(r1.id, true)).toEqual({ ok: true });
    expect(shape(await rowsOf(session))).toEqual(["1:W✓", "2:P", "4:P", "5:E", "6:P✓"]);
  });

  it("unmarking deletes the highest empty prescribed row; with none, the highest prescribed row becomes an extra", async () => {
    const [r1] = await rowsOf(session);
    expect(await actions.setSetWarmup(r1.id, false)).toEqual({ ok: true });
    expect(shape(await rowsOf(session))).toEqual(["1:P✓", "2:P", "5:E", "6:P✓"]);
    await log((await rowsOf(session))[1].id, 80, 8);
    await actions.setSetWarmup(r1.id, true); // the empty extra 5 takes the slot
    expect(shape(await rowsOf(session))).toEqual(["1:W✓", "2:P✓", "5:P", "6:P✓"]);
    await log((await rowsOf(session))[2].id, 80, 8);
    expect(await actions.setSetWarmup(r1.id, false)).toEqual({ ok: true });
    expect(shape(await rowsOf(session))).toEqual(["1:P✓", "2:P✓", "5:P✓", "6:E✓"]);
  });

  it("refuses one of the program's own warm-ups (INVALID) and malformed calls", async () => {
    const [programWarmup] = await rowsOf(session, 1);
    expect(programWarmup).toMatchObject({ setNumber: 1, setType: "WARMUP" });
    expect(await actions.setSetWarmup(programWarmup.id, false)).toEqual({ ok: false, reason: "INVALID" });
    expect((await prisma.setLog.findUniqueOrThrow({ where: { id: programWarmup.id } })).setType).toBe("WARMUP");
    const [r1] = await rowsOf(session);
    expect(await actions.setSetWarmup(r1.id, "yes" as unknown as boolean)).toEqual({ ok: false, reason: "INVALID" });
    expect(await actions.setSetWarmup(r1.id, true, [1 as unknown as string])).toEqual({ ok: false, reason: "INVALID" });
    expect(await actions.setSetWarmup(r1.id, true, Array.from({ length: 61 }, (_, i) => `x${i}`))).toEqual({
      ok: false,
      reason: "INVALID",
    });
    expect((await prisma.setLog.findUniqueOrThrow({ where: { id: r1.id } })).setType).toBe("WORKING");
  });

  it("another user's set, or a missing one, is CLOSED and nothing changes", async () => {
    const [r1] = await rowsOf(session);
    auth.userId = `${RUN_ID}-intruder`;
    try {
      expect(await actions.setSetWarmup(r1.id, true)).toEqual({ ok: false, reason: "CLOSED" });
    } finally {
      auth.userId = USER_ID;
    }
    expect(await actions.setSetWarmup(`${RUN_ID}-missing`, true)).toEqual({ ok: false, reason: "CLOSED" });
    expect((await prisma.setLog.findUniqueOrThrow({ where: { id: r1.id } })).setType).toBe("WORKING");
  });

  it("racing a set write and an extra on the same exercise: all commit, one replacement, unique set numbers", async () => {
    const s = await start(); // the session above is still open: resumed
    expect(s).toBe(session);
    await actions.setSetWarmup((await rowsOf(session))[0].id, false);
    const before = await rowsOf(session);
    const logId = (await prisma.setLog.findUniqueOrThrow({ where: { id: before[0].id } })).exerciseLogId;
    const [mark, write, extra] = await Promise.all([
      actions.setSetWarmup(before[0].id, true),
      actions.syncSets([{ setLogId: before[1].id, weightKg: 81, reps: 8, rir: null, done: true }]),
      actions.addExtraSet(logId),
    ]);
    expect(mark).toEqual({ ok: true });
    expect(write.results[0].ok).toBe(true);
    expect(extra).toEqual({ ok: true });
    const after = await rowsOf(session);
    const numbers = after.map((r) => r.setNumber);
    expect(new Set(numbers).size).toBe(numbers.length);
    // Two rows came in at most (the extra, and a replacement only if the extra wasn't there to take the slot).
    expect(after.length - before.length).toBeLessThanOrEqual(2);
    expect(after.filter((r) => r.setType !== "WARMUP" && !r.isExtra).length).toBe(3);
    expect(after.find((r) => r.id === before[1].id)).toMatchObject({ weightKg: 81, isCompleted: true });
  });

  it("a finished session is CLOSED", async () => {
    await finish(session);
    const [r1] = await rowsOf(session);
    expect(await actions.setSetWarmup(r1.id, r1.setType !== "WARMUP")).toEqual({ ok: false, reason: "CLOSED" });
    await redirectOf(actions.deleteWorkoutSession(session));
  });
});

describe("a marked warm-up at the finish", () => {
  let base: string;

  beforeAll(async () => {
    // An earlier 40 × 8: a later 40 × 10 is a rep record at that load.
    base = await start();
    await log((await rowsOf(base))[0].id, 40, 8);
    await finish(base);
  });

  afterAll(async () => {
    await redirectOf(actions.deleteWorkoutSession(base));
  });

  it("unmarked (the defect): the warm-up is a record and counts in the totals", async () => {
    const s = await start();
    const rows = await rowsOf(s);
    await log(rows[0].id, 40, 10);
    await log(rows[1].id, 80, 8);
    await log(rows[2].id, 80, 8);
    await finish(s);
    expect(await repRecordsAt(s, 40)).toBe(1);
    expect(await totals(s)).toEqual({ totalVolumeKg: 1680, totalWorkingSets: 3, totalReps: 26 });
    await redirectOf(actions.deleteWorkoutSession(s));
  });

  it("marked: no record, the totals and the next workout's last time leave it out", async () => {
    const s = await start();
    const rows = await rowsOf(s);
    await log(rows[0].id, 40, 10);
    await log(rows[1].id, 80, 8);
    await log(rows[2].id, 80, 8);
    expect(await actions.setSetWarmup(rows[0].id, true)).toEqual({ ok: true });
    const replacement = (await rowsOf(s))[3];
    await log(replacement.id, 80, 8);
    await finish(s);
    expect(await repRecordsAt(s, 40)).toBe(0);
    expect(await totals(s)).toEqual({ totalVolumeKg: 1920, totalWorkingSets: 3, totalReps: 24 });

    const next = await start();
    const nextLog = await prisma.workoutExerciseLog.findFirstOrThrow({
      where: { sessionId: next, exerciseId: exerciseIds[0] },
      select: { id: true },
    });
    const prev = (await getPreviousPerformances(USER_ID, next)).get(nextLog.id)!;
    expect(prev.refSessionId).toBe(s);
    expect(prev.sets.map((x) => [x.weightKg, x.reps, x.isExtra])).toEqual([
      [80, 8, false],
      [80, 8, false],
      [80, 8, false],
    ]);
    // Discard the open next session (nothing logged) by deleting it directly; then the marked one.
    await prisma.workoutSession.delete({ where: { id: next } });
    await redirectOf(actions.deleteWorkoutSession(s));
  });
});

describe("marking in the 24-hour edit", () => {
  let base: string;
  let target: string;
  let later: string;

  beforeAll(async () => {
    base = await start();
    await log((await rowsOf(base))[0].id, 40, 8);
    await finish(base);
  });

  afterAll(async () => {
    for (const id of [later, target, base]) if (id) await redirectOf(actions.deleteWorkoutSession(id)).catch(() => {});
  });

  it("recomputes the totals, takes the record away and re-judges the later workout; no row is created", async () => {
    target = await start();
    const rows = await rowsOf(target);
    await log(rows[0].id, 40, 10);
    await log(rows[1].id, 80, 8);
    await log(rows[2].id, 80, 8);
    await finish(target);
    later = await start();
    await log((await rowsOf(later))[0].id, 40, 9);
    await finish(later);
    expect(await repRecordsAt(target, 40)).toBe(1);
    expect(await repRecordsAt(later, 40)).toBe(0); // 40 × 10 stands above it

    const url = await redirectOf(
      actions.editFinishedWorkout(target, [{ setLogId: rows[0].id, weightKg: 40, reps: 10, rir: null, warmup: true }]),
    );
    expect(url).toBe(`/app/workout/${target}/summary?corrigido=1`);
    expect(shape(await rowsOf(target))).toEqual(["1:W✓", "2:P✓", "3:P✓"]);
    expect(await totals(target)).toEqual({ totalVolumeKg: 1280, totalWorkingSets: 2, totalReps: 16 });
    expect(await repRecordsAt(target, 40)).toBe(0);
    expect(await repRecordsAt(later, 40)).toBe(1); // now the best at 40 kg after the earlier 40 × 8
  });

  it("a marked row can be counted again, with corrected values in the same save", async () => {
    const rows = await rowsOf(target);
    await redirectOf(
      actions.editFinishedWorkout(target, [{ setLogId: rows[0].id, weightKg: 82.5, reps: 8, rir: 1, warmup: false }]),
    );
    expect(shape(await rowsOf(target))).toEqual(["1:P✓", "2:P✓", "3:P✓"]);
    expect((await rowsOf(target))[0]).toMatchObject({ weightKg: 82.5, reps: 8 });
    expect(await totals(target)).toEqual({ totalVolumeKg: 1940, totalWorkingSets: 3, totalReps: 24 });
  });

  it("marking with changed values applies both", async () => {
    const rows = await rowsOf(target);
    await redirectOf(
      actions.editFinishedWorkout(target, [{ setLogId: rows[0].id, weightKg: 40, reps: 12, rir: null, warmup: true }]),
    );
    expect((await rowsOf(target))[0]).toMatchObject({ setType: "WARMUP", weightKg: 40, reps: 12 });
    await redirectOf(actions.editFinishedWorkout(target, [{ setLogId: rows[0].id, weightKg: 80, reps: 8, rir: null, warmup: false }]));
  });

  it("marking every set is EMPTY and commits nothing", async () => {
    const rows = await rowsOf(target);
    const r = await actions.editFinishedWorkout(
      target,
      rows.map((x) => ({ setLogId: x.id, weightKg: x.weightKg, reps: x.reps, rir: null, warmup: true })),
    );
    expect(r).toEqual({ ok: false, reason: "EMPTY" });
    expect(shape(await rowsOf(target))).toEqual(["1:P✓", "2:P✓", "3:P✓"]);
  });

  it("remove wins over warmup", async () => {
    const rows = await rowsOf(target);
    await redirectOf(
      actions.editFinishedWorkout(target, [{ setLogId: rows[0].id, weightKg: null, reps: null, rir: null, remove: true, warmup: true }]),
    );
    expect((await rowsOf(target))[0]).toMatchObject({ setType: "WORKING", isCompleted: false, weightKg: null });
  });

  it("a program warm-up can't be counted, and a warm-up row without warmup:false is refused", async () => {
    const s = await start();
    const [programWarmup] = await rowsOf(s, 1);
    await log(programWarmup.id, 20, 10);
    await log((await rowsOf(s))[0].id, 80, 8);
    await finish(s);
    try {
      expect(
        await actions.editFinishedWorkout(s, [{ setLogId: programWarmup.id, weightKg: 20, reps: 10, rir: null, warmup: false }]),
      ).toEqual({ ok: false, reason: "INVALID" });
      expect(await actions.editFinishedWorkout(s, [{ setLogId: programWarmup.id, weightKg: 25, reps: 10, rir: null }])).toEqual({
        ok: false,
        reason: "INVALID",
      });
      expect((await prisma.setLog.findUniqueOrThrow({ where: { id: programWarmup.id } })).weightKg).toBe(20);
    } finally {
      await redirectOf(actions.deleteWorkoutSession(s));
    }
  });

  it("a filled extra takes the slot", async () => {
    const s = await start();
    const rows = await rowsOf(s);
    const exerciseLogId = (await prisma.setLog.findUniqueOrThrow({ where: { id: rows[0].id } })).exerciseLogId;
    await actions.addExtraSet(exerciseLogId);
    await actions.addExtraSet(exerciseLogId);
    const all = await rowsOf(s);
    await log(all[0].id, 40, 10);
    await log(all[1].id, 80, 8);
    await log(all[2].id, 80, 8);
    await log(all[4].id, 80, 8); // the second extra; the first stays empty
    await finish(s);
    try {
      await redirectOf(actions.editFinishedWorkout(s, [{ setLogId: all[0].id, weightKg: 40, reps: 10, rir: null, warmup: true }]));
      expect(shape(await rowsOf(s))).toEqual(["1:W✓", "2:P✓", "3:P✓", "4:E", "5:P✓"]);
    } finally {
      await redirectOf(actions.deleteWorkoutSession(s));
    }
  });

  it("past 24 h it is EXPIRED", async () => {
    const s = await start();
    const [r1] = await rowsOf(s);
    await log(r1.id, 40, 10);
    await finish(s);
    const past = new Date(Date.now() - 25 * 3_600_000);
    await prisma.workoutSession.update({ where: { id: s }, data: { finishedAt: past, updatedAt: past } });
    expect(await actions.editFinishedWorkout(s, [{ setLogId: r1.id, weightKg: 40, reps: 10, rir: null, warmup: true }])).toEqual({
      ok: false,
      reason: "EXPIRED",
    });
    expect((await prisma.setLog.findUniqueOrThrow({ where: { id: r1.id } })).setType).toBe("WORKING");
    await prisma.workoutSession.delete({ where: { id: s } });
  });
});
