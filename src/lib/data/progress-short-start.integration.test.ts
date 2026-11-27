import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { startOfWeek } from "@/lib/training/week";
import { getWeekRows } from "./progress";

/**
 * Progress's muscle averages leave out the week a program was activated in
 * after its Monday when that week fell short (getWeekRows shortStart): a
 * Tuesday/Wednesday start isn't the streak's neutral entry week, but its two
 * workouts aren't a full week either. Against the real local Postgres.
 */

const RUN_ID = `short-start-${Date.now()}`;
const DAY_MS = 86_400_000;
const HOUR = 3_600_000;
const NOW = new Date();
/** Monday 00:00 São Paulo of the week before this one. */
const LAST_MONDAY = new Date(startOfWeek(NOW).getTime() - 7 * DAY_MS);
/** `day` days after last week's Monday, at `hour` (São Paulo). */
const at = (day: number, hour = 18) => new Date(LAST_MONDAY.getTime() + day * DAY_MS + hour * HOUR);

const users: string[] = [];
let bench: string;

/** A user with a 5-day program activated at `startedAt` and workouts on last week's `days`. */
async function trainee(name: string, startedAt: Date, days: number[], track = "primary", userId?: string) {
  const id = userId ?? `${RUN_ID}-${name}`;
  if (!userId) {
    users.push(id);
    await prisma.user.create({ data: { id, name: id, email: `${id}@fgpower.test`, emailVerified: true } });
    await prisma.profile.create({ data: { userId: id, displayName: name, daysPerWeek: 5 } });
  }
  const program = await prisma.userProgram.create({
    data: {
      userId: id,
      name,
      status: "ACTIVE",
      daysPerWeek: 5,
      days: { create: [0, 1, 2, 3, 4].map((dayIndex) => ({ name: `Dia ${dayIndex + 1}`, dayIndex, exercises: { create: [{ exerciseId: bench, sortOrder: 0 }] } })) },
    },
    include: { days: { orderBy: { dayIndex: "asc" } } },
  });
  const enrollment = await prisma.programEnrollment.create({
    data: { userId: id, programId: program.id, status: "ACTIVE", startedAt, programSnapshot: {}, track },
  });
  for (const [i, day] of days.entries()) {
    const finishedAt = at(day);
    await prisma.workoutSession.create({
      data: {
        userId: id,
        enrollmentId: enrollment.id,
        programId: program.id,
        programDayId: program.days[i % 5].id,
        programDayIndex: i % 5,
        name: program.days[i % 5].name,
        status: "COMPLETED",
        startedAt: new Date(finishedAt.getTime() - HOUR),
        finishedAt,
        totalWorkingSets: 3,
        programWeek: 1,
      },
    });
  }
  return { id, enrollmentId: enrollment.id };
}

const lastWeekRow = async (userId: string) => {
  const rows = await getWeekRows(userId, NOW);
  return rows[rows.length - 2];
};

beforeAll(async () => {
  bench = (await prisma.exercise.findUniqueOrThrow({ where: { slug: "barbell-bench-press-medium-grip" } })).id;
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.$disconnect();
});

describe("getWeekRows shortStart", () => {
  it("activated on Wednesday with 2 of 5 workouts: a short start", async () => {
    const u = await trainee("wed-short", at(2, 9), [3, 4]);
    expect(await lastWeekRow(u.id)).toMatchObject({ enrollmentId: u.enrollmentId, done: 2, target: 5, met: false, neutral: false, shortStart: true });
  });

  it("activated on Wednesday with the target met: the week counts", async () => {
    const u = await trainee("wed-met", at(2, 9), [2, 3, 4, 5, 6]);
    expect(await lastWeekRow(u.id)).toMatchObject({ met: true, shortStart: false });
  });

  it("activated on Monday and short: an ordinary short week", async () => {
    const u = await trainee("mon-short", at(0, 9), [3, 4]);
    expect(await lastWeekRow(u.id)).toMatchObject({ met: false, shortStart: false });
  });

  it("a mobility track activated on Wednesday doesn't drop the strength program's week", async () => {
    const strength = await trainee("strength", new Date(LAST_MONDAY.getTime() - 21 * DAY_MS), [0, 1, 3]);
    await trainee("mobility", at(2, 9), [4], "mobility", strength.id);
    expect(await lastWeekRow(strength.id)).toMatchObject({ enrollmentId: strength.enrollmentId, met: false, shortStart: false });
  });
});
