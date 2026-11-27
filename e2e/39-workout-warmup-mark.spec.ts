import "dotenv/config";
import { test, expect, devices, type Page } from "@playwright/test";
import { pool as db } from "./db";
import {
  QUINTA,
  expectSetSaved,
  finishAndSave,
  newUserOnGd1,
  prescribedKgBoxes,
  recordSet,
  sessionIdFromUrl,
  startDayFromToday,
  todayDayRow,
  waitForWorkoutScreen,
  warmupKgBoxes,
} from "./workout-helpers";

/*
 * A warm-up typed in a working row, marked "Aquecimento" on the workout
 * screen (and undone): from the row's number (its menu), and from the load
 * question a first load far below last time's raises ("40 kg? Último: 80 kg"
 * → "É aquecimento"). A marked row moves to the warm-ups, stops counting, and
 * a working row takes its place; undo puts it back. Online only.
 */

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { defaultBrowserType, ...iPhone } = devices["iPhone 13"];
test.use({ ...iPhone, timezoneId: "America/Sao_Paulo", locale: "pt-BR" });
test.describe.configure({ timeout: 180_000 });

const announcer = (page: Page) => page.locator("[data-workout-announcer]");

/** The first exercise's rows as saved: kind, extra, values, ✓ — in set order. */
async function firstExerciseSets(sessionId: string) {
  const { rows } = await db.query<{ setType: string; isExtra: boolean; weightKg: number | null; reps: number | null; isCompleted: boolean }>(
    `select l."setType", l."isExtra", l."weightKg", l.reps, l."isCompleted"
       from "SetLog" l join "WorkoutExerciseLog" e on e.id = l."exerciseLogId"
      where e."sessionId" = $1 and e."sortOrder" = 0 order by l."setNumber"`,
    [sessionId],
  );
  return rows.map((r) => ({ ...r, weightKg: r.weightKg === null ? null : Number(r.weightKg) }));
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test("the row's number marks a set as warm-up: it moves to the warm-ups, a working row takes its place, and undo puts it back", async ({
  page,
}) => {
  await newUserOnGd1(page, "warmup-mark");
  const sessionId = await startDayFromToday(page, QUINTA);
  await recordSet(page, 1, "40", "10");
  const before = await firstExerciseSets(sessionId);

  // The number is the row's menu: a 44 px target on the 390 px grid (no sixth column).
  const menu = page.getByRole("button", { name: "Série 1 — opções", exact: true });
  const box = (await menu.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await noSideScroll(page);
  await menu.click();
  const sheet = page.getByRole("dialog", { name: "Série 1" });
  await expect(sheet).toContainText(/40\s?kg × 10/);
  await expect(sheet).toContainText("Aquecimento não conta para recordes, volume nem próxima carga.");
  await sheet.getByRole("button", { name: "Marcar como aquecimento" }).click();
  await expect(sheet).toHaveCount(0);

  // After the program's two (folded) warm-ups: "Aquecimento 3", ✓'d, its values kept.
  const warmups = page.getByRole("region", { name: "Aquecimento" });
  await expect(warmups.getByLabel("Aquecimento 3 — kg", { exact: true })).toHaveValue("40");
  await expect(warmupKgBoxes(page)).toHaveCount(1);
  await expect(warmups).toContainText("2 séries leves");
  await expect(warmups).toContainText("Não conta para recordes, volume nem próxima carga.");
  await expect(page.getByRole("button", { name: "Aquecimento 3 feita — toque para desfazer", exact: true })).toBeVisible();
  await expect(announcer(page)).toContainText("Série 1 virou aquecimento. Não conta para recordes nem volume.");
  // Focus lands on the undo (no keyboard pops up).
  const undo = page.getByRole("button", { name: "Aquecimento 3 — contar como série do treino", exact: true });
  await expect(undo).toBeFocused();
  // Three working rows again, all open: a new empty row took the slot.
  await expect(page.getByText("Séries do treino · 3", { exact: true })).toBeVisible();
  await expect(prescribedKgBoxes(page)).toHaveCount(3);
  for (const n of [1, 2, 3]) await expect(page.getByLabel(`Série ${n} — kg`, { exact: true })).toHaveValue("");
  await noSideScroll(page);
  await expect
    .poll(async () => (await firstExerciseSets(sessionId)).map((s) => `${s.setType}${s.isExtra ? "+x" : ""}`).join(","))
    .toBe("WARMUP,WARMUP,WARMUP,WORKING,WORKING,WORKING");

  // Typing in the marked row keeps it a warm-up.
  await warmups.getByLabel("Aquecimento 3 — kg", { exact: true }).fill("42,5");
  await page.getByRole("heading", { level: 1 }).focus();
  await expect
    .poll(async () => (await firstExerciseSets(sessionId))[2])
    .toMatchObject({ setType: "WARMUP", weightKg: 42.5, isCompleted: true });
  await expect(warmups.getByLabel("Aquecimento 3 — kg", { exact: true })).toHaveValue("42,5");

  // Undo: back to Série 1, the untouched replacement row is gone.
  await undo.click();
  await expect(announcer(page)).toContainText("Aquecimento 3 voltou a contar como série do treino.");
  await expect(page.getByLabel("Série 1 — kg", { exact: true })).toHaveValue("42,5");
  await expect(page.getByRole("button", { name: "Série 1 feita — toque para desfazer", exact: true })).toBeVisible();
  await expect(warmupKgBoxes(page)).toHaveCount(0);
  await expect(prescribedKgBoxes(page)).toHaveCount(3);
  await expect.poll(async () => (await firstExerciseSets(sessionId)).length).toBe(before.length);
  expect((await firstExerciseSets(sessionId)).map((s) => s.setType)).toEqual(before.map((s) => s.setType));

  // Marked again and finished: only the working sets count.
  await page.getByRole("button", { name: "Série 1 — opções", exact: true }).click();
  await page.getByRole("dialog", { name: "Série 1" }).getByRole("button", { name: "Marcar como aquecimento" }).click();
  await expect(prescribedKgBoxes(page)).toHaveCount(3);
  await recordSet(page, 1, "80", "8");
  await recordSet(page, 2, "80", "8");
  await recordSet(page, 3, "80", "8");
  const summary = await finishAndSave(page);
  const { rows } = await db.query<{ totalWorkingSets: number; totalVolumeKg: number }>(
    `select "totalWorkingSets", "totalVolumeKg" from "WorkoutSession" where id = $1`,
    [sessionIdFromUrl(summary)],
  );
  expect(rows[0].totalWorkingSets).toBe(3);
  expect(Number(rows[0].totalVolumeKg)).toBe(3 * 80 * 8);
});

test("a first load far below last time's asks 'É aquecimento': it marks and ✓'s the row as a warm-up, without rest or PR", async ({
  page,
}) => {
  await newUserOnGd1(page, "warmup-ask");
  await startDayFromToday(page, QUINTA);
  await recordSet(page, 1, "80", "8");
  await finishAndSave(page);
  await page.goto("/app/today");
  const day = todayDayRow(page, QUINTA);
  await day.getByRole("button", { name: "Refazer" }).click();
  await Promise.all([
    page.waitForURL(/\/app\/workout\//, { timeout: 30_000 }),
    day.getByRole("button", { name: "Sim, treinar de novo" }).click(),
  ]);
  await waitForWorkoutScreen(page);
  const sessionId = sessionIdFromUrl(page.url());

  // 40 against 80 is exactly half: the typo guard lets it through, the warm-up question doesn't.
  await page.getByLabel("Série 1 — kg", { exact: true }).fill("40");
  await page.getByLabel("Série 1 — repetições", { exact: true }).fill("10");
  await page.getByRole("button", { name: "Concluir série 1", exact: true }).click();
  const check = page.locator("[data-set-row]").filter({ has: page.getByLabel("Série 1 — kg", { exact: true }) }).getByRole("alert");
  await expect(check).toContainText(/40\s?kg\? Último: 80\s?kg/);
  const buttons = check.getByRole("button");
  await expect(buttons).toHaveText(["Corrigir", "É aquecimento", "Está certo"]);
  // The question on its own line, the three buttons on one line below it, inside 390 px.
  const tops = await buttons.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  const textBottom = await check.locator("span").first().evaluate((el) => el.getBoundingClientRect().bottom);
  expect(tops[0]).toBeGreaterThanOrEqual(Math.floor(textBottom));
  await noSideScroll(page);

  await check.getByRole("button", { name: "É aquecimento" }).click();
  const warmups = page.getByRole("region", { name: "Aquecimento" });
  await expect(warmups.getByLabel("Aquecimento 3 — kg", { exact: true })).toHaveValue("40");
  await expect(page.getByRole("button", { name: "Aquecimento 3 feita — toque para desfazer", exact: true })).toBeVisible();
  await expect(page.locator("[data-rest-state]")).toHaveCount(0);
  await expect(page.locator("[data-pr-mark]")).toHaveCount(0);
  await expect(prescribedKgBoxes(page)).toHaveCount(3);
  await expect
    .poll(async () => (await firstExerciseSets(sessionId))[2])
    .toMatchObject({ setType: "WARMUP", weightKg: 40, reps: 10, isCompleted: true });

  // A real first set: no question. After it, a light set is a back-off — never asked as a warm-up.
  await recordSet(page, 1, "80", "8");
  await recordSet(page, 2, "40", "12");
  // Far below even the typo guard's line: its old two-button question, no "É aquecimento".
  await page.getByLabel("Série 3 — kg", { exact: true }).fill("20");
  await page.getByLabel("Série 3 — repetições", { exact: true }).fill("12");
  await page.getByRole("button", { name: "Concluir série 3", exact: true }).click();
  const check3 = page.locator("[data-set-row]").filter({ has: page.getByLabel("Série 3 — kg", { exact: true }) }).getByRole("alert");
  await expect(check3).toContainText(/20\s?kg\? Último: 80\s?kg/);
  await expect(check3.getByRole("button")).toHaveText(["Corrigir", "Está certo"]);
  await check3.getByRole("button", { name: "Está certo" }).click();
  await expectSetSaved(page, "Série 3");
});

test("'Está certo' on the warm-up question logs a working set and is not asked again for that number", async ({ page }) => {
  await newUserOnGd1(page, "warmup-ask-keep");
  await startDayFromToday(page, QUINTA);
  await recordSet(page, 1, "80", "8");
  await finishAndSave(page);
  await page.goto("/app/today");
  const day = todayDayRow(page, QUINTA);
  await day.getByRole("button", { name: "Refazer" }).click();
  await Promise.all([
    page.waitForURL(/\/app\/workout\//, { timeout: 30_000 }),
    day.getByRole("button", { name: "Sim, treinar de novo" }).click(),
  ]);
  await waitForWorkoutScreen(page);

  await page.getByLabel("Série 1 — kg", { exact: true }).fill("45");
  await page.getByLabel("Série 1 — repetições", { exact: true }).fill("10");
  await page.getByRole("button", { name: "Concluir série 1", exact: true }).click();
  const check = page.locator("[data-set-row]").first().getByRole("alert");
  await expect(check).toContainText(/45\s?kg\? Último: 80\s?kg/);
  await check.getByRole("button", { name: "Está certo" }).click();
  await expectSetSaved(page, "Série 1");
  await expect(warmupKgBoxes(page)).toHaveCount(0);
  // Un-✓ and ✓ again with the same number: not asked twice. (A second tap on the same ✓ within 400 ms is
  // taken for a double tap and ignored, so each tap waits that long.)
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Série 1 feita — toque para desfazer", exact: true }).click();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Concluir série 1", exact: true }).click();
  await expectSetSaved(page, "Série 1");
  await expect(page.locator("[data-set-row]").first().getByRole("alert")).toHaveCount(0);
});

test("offline, marking says so and changes nothing; back online it works", async ({ page, context }) => {
  await newUserOnGd1(page, "warmup-offline");
  await startDayFromToday(page, QUINTA);
  await recordSet(page, 1, "40", "10");

  await context.setOffline(true);
  await page.getByRole("button", { name: "Série 1 — opções", exact: true }).click();
  await page.getByRole("dialog", { name: "Série 1" }).getByRole("button", { name: "Marcar como aquecimento" }).click();
  await expect(page.getByText("Não foi possível marcar como aquecimento. Sem conexão.")).toBeVisible({ timeout: 15_000 });
  // Back where it was: a working row, still ✓'d with its values.
  await expect(page.getByLabel("Série 1 — kg", { exact: true })).toHaveValue("40");
  await expect(page.getByRole("button", { name: "Série 1 feita — toque para desfazer", exact: true })).toBeVisible();
  await expect(warmupKgBoxes(page)).toHaveCount(0);

  await context.setOffline(false);
  await page.getByRole("button", { name: "Série 1 — opções", exact: true }).click();
  await page.getByRole("dialog", { name: "Série 1" }).getByRole("button", { name: "Marcar como aquecimento" }).click();
  await expect(page.getByRole("region", { name: "Aquecimento" }).getByLabel("Aquecimento 3 — kg", { exact: true })).toHaveValue("40");
  await expect(prescribedKgBoxes(page)).toHaveCount(3);
});
