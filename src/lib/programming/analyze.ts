import "server-only";
import { prisma } from "@/lib/db";
import { analyzeProgram, type ProgramRuleDay } from "./rules";

/**
 * A user program as the rules read it (rules.ts ProgramRuleDay), with what
 * judges its weeks: the frequency, the weekly guidance and the GD template it
 * came from. Shared by the program analysis and Today's weekly review.
 */
export async function loadProgramRuleDays(programId: string): Promise<{
  days: ProgramRuleDay[];
  daysPerWeek: number | undefined;
  weeklyGuidance: unknown;
  templateSlug: string | null;
}> {
  const [program, days] = await Promise.all([
    prisma.userProgram.findUnique({
      where: { id: programId },
      select: { daysPerWeek: true, weeklyGuidance: true, sourceTemplate: { select: { slug: true } } },
    }),
    prisma.userProgramDay.findMany({
      where: { programId },
      orderBy: { dayIndex: "asc" },
      include: {
        exercises: {
          include: {
            exercise: {
              select: {
                nameEn: true,
                namePt: true,
                category: true,
                mechanics: true,
                movementPattern: { select: { id: true } },
                muscles: { select: { role: true, muscle: { select: { id: true, nameEn: true, namePt: true, group: true } } } },
              },
            },
          },
        },
      },
    }),
  ]);

  const ruleDays: ProgramRuleDay[] = days.map((day) => ({
    dayIndex: day.dayIndex,
    nameEn: day.name,
    namePt: day.name,
    weekday: day.weekday,
    exercises: day.exercises.map((ex) => ({
      exerciseId: ex.exerciseId,
      nameEn: ex.exercise.nameEn,
      namePt: ex.exercise.namePt,
      primaryMuscleGroups: ex.exercise.muscles.filter((m) => m.role === "PRIMARY").map((m) => m.muscle.group as never),
      primaryMuscles: ex.exercise.muscles
        .filter((m) => m.role === "PRIMARY")
        .map(({ muscle }) => ({ id: muscle.id, nameEn: muscle.nameEn, namePt: muscle.namePt })),
      secondaryMuscles: ex.exercise.muscles
        .filter((m) => m.role === "SECONDARY")
        .map(({ muscle }) => ({ id: muscle.id, nameEn: muscle.nameEn, namePt: muscle.namePt })),
      movementPattern: ex.exercise.movementPattern?.id ?? null,
      mechanics: ex.exercise.mechanics,
      rirTarget: ex.rirTarget,
      sets: ex.sets,
      category: ex.exercise.category,
    })),
  }));

  return {
    days: ruleDays,
    daysPerWeek: program?.daysPerWeek,
    weeklyGuidance: program?.weeklyGuidance ?? [],
    templateSlug: program?.sourceTemplate?.slug ?? null,
  };
}

export async function analyzeUserProgram(programId: string) {
  const { days, daysPerWeek } = await loadProgramRuleDays(programId);
  return analyzeProgram(days, { sessionsPerWeek: daysPerWeek });
}
