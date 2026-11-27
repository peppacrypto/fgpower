import type { SharedWorkout } from "@/lib/data/share";
import { toPublicWorkoutView } from "@/lib/social/public-workout";
import type { ProfileImageData } from "./profile-card";
import { workoutImageData, type WorkoutImageData } from "./workout-images";

/**
 * Sample data for the share images (preview.test.ts renders them to PNG for
 * a visual review). The workouts go through the routes' own pipeline — a
 * stored summary → toPublicWorkoutView → workoutImageData — so a fixture
 * can't show what a real image never would. The "full" cases are the worst
 * the limits allow: the longest name, caption and bio, every optional block.
 */

interface WorkoutCase {
  summary: unknown;
  showLoads: boolean;
  ordinal: number;
  author: { name: string; username: string | null };
  caption: string | null;
}

function workout({ summary, showLoads, ordinal, author, caption }: WorkoutCase): WorkoutImageData {
  // Only the fields workoutImageData reads.
  return workoutImageData({
    view: toPublicWorkoutView(summary, showLoads),
    finishedAt: new Date("2026-09-28T21:30:00Z"),
    durationSeconds: null,
    ordinal,
    author,
    activity: { caption },
  } as unknown as SharedWorkout);
}

const set = (weightKg: number, reps: number) => ({ weightKg, reps });

const shortSummary = {
  workoutName: "Segunda — Superior",
  durationSeconds: 3480,
  totalWorkingSets: 14,
  totalVolumeKg: 6850,
  exercises: [
    { name: "Supino reto", workingSets: 4, bestSet: set(80, 8) },
    { name: "Remada curvada", workingSets: 4, bestSet: set(70, 10) },
    { name: "Desenvolvimento com halteres", workingSets: 3, bestSet: set(24, 10) },
    { name: "Prancha", workingSets: 3, bestSet: set(0, 45), timed: true },
  ],
  prs: [],
};

const fullSummary = {
  // 60 characters, in capitals: the widest name the image can get.
  workoutName: "TREINO A — SUPERIOR COM ÊNFASE EM PEITORAL, OMBROS E TRÍCEPS",
  durationSeconds: 4320,
  totalWorkingSets: 38,
  totalVolumeKg: 12400,
  exercises: [
    { name: "Supino reto com barra", workingSets: 4, bestSet: set(102.5, 6) },
    { name: "Supino inclinado com halteres", workingSets: 4, bestSet: set(36, 10) },
    { name: "Desenvolvimento militar em pé com barra", workingSets: 4, bestSet: set(57.5, 8) },
    { name: "Remada curvada pronada", workingSets: 4, bestSet: set(82.5, 10) },
    { name: "Elevação lateral com halteres", workingSets: 3, bestSet: set(12, 15) },
    { name: "Tríceps na polia com corda", workingSets: 3, bestSet: set(32.5, 12) },
    { name: "Crucifixo na máquina", workingSets: 3, bestSet: set(55, 12) },
    { name: "Tríceps francês", workingSets: 3, bestSet: set(27.5, 12) },
    { name: "Face pull", workingSets: 3, bestSet: set(25, 15) },
    { name: "Flexão de braço", workingSets: 3, bestSet: set(0, 18) },
    { name: "Prancha", workingSets: 2, bestSet: set(0, 60), timed: true },
    { name: "Abdominal na polia", workingSets: 2, bestSet: set(40, 15) },
  ],
  prs: [
    { exerciseName: "Supino reto com barra", kind: "MAX_WEIGHT", value: 102.5, weightKg: 102.5, reps: 6 },
    { exerciseName: "Supino reto com barra", kind: "ESTIMATED_1RM", value: 122.75, weightKg: 102.5, reps: 6 },
    { exerciseName: "Supino reto com barra", kind: "MAX_REPS_AT_WEIGHT", value: 12, weightKg: 82.5, reps: 12 },
    { exerciseName: "Supino inclinado com halteres", kind: "MAX_WEIGHT", value: 36, weightKg: 36, reps: 10 },
    { exerciseName: "Desenvolvimento militar em pé com barra", kind: "ESTIMATED_1RM", value: 72.8, weightKg: 57.5, reps: 8 },
    { exerciseName: "Remada curvada pronada", kind: "MAX_REPS_AT_WEIGHT", value: 10, weightKg: 82.5, reps: 10 },
    { exerciseName: "Prancha", kind: "MAX_REPS_AT_WEIGHT", value: 60, weightKg: 0, reps: 60 },
  ],
};

export const WORKOUT_FIXTURES: Record<"short" | "full" | "hidden-loads", WorkoutImageData> = {
  short: workout({ summary: shortSummary, showLoads: true, ordinal: 7, author: { name: "Fernando", username: "fernando" }, caption: null }),
  full: workout({
    summary: fullSummary,
    showLoads: true,
    // A milestone, so the "Dossiê nº" pill shows.
    ordinal: 50,
    author: { name: "Maria Fernanda de Albuquerque Cavalcanti", username: "mariafernanda_cavalcanti" },
    // 120 characters.
    caption: "Treino pesado hoje, mas saiu. Supino subiu de novo e a remada finalmente travou no alto. Semana que vem tem mais carga!!",
  }),
  "hidden-loads": workout({
    summary: fullSummary,
    showLoads: false,
    ordinal: 42,
    author: { name: "Atleta sem usuário", username: null },
    caption: "Dia de superior.",
  }),
};

export const PROFILE_FIXTURES: Record<"full" | "private-initials", ProfileImageData> = {
  full: {
    name: "Fernando Gonçalves",
    username: "fernando",
    // 120 characters.
    bio: "Treino desde 2019. Powerlifting amador, 83 kg. Aqui registro cada sessão, os recordes e o que aprendi errando no caminho",
    followers: 128,
    following: 64,
    program: "Hipertrofia 4x — Superior/Inferior",
    isPrivate: false,
    // The preview test draws one: a real avatar only ever arrives as a data URI.
    avatar: null,
  },
  "private-initials": {
    // 40 characters.
    name: "Maria Fernanda de Albuquerque Cavalcanti",
    username: "mariafernanda_cavalcanti",
    bio: null,
    followers: 1,
    following: 0,
    program: null,
    isPrivate: true,
    avatar: null,
  },
};
