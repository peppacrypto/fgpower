# Programming Rules

FGPOWER's "smart program feedback" (spec §12) is a set of **deterministic heuristics**,
not an AI/LLM call. Every rule lives in `src/lib/programming/rules.ts`
(`analyzeProgram()`), is unit-tested (`src/lib/programming/rules.test.ts`), and runs
against any program — the flagship template, a customized fork, or a fully custom
program — via `src/lib/programming/analyze.ts`.

None of these rules are a hard block. Every message shown to the user is framed, and
literally suffixed in the UI, as *"guidance, not a prohibition"* — the user can always
proceed regardless.

## Rules and their thresholds

### 1. Weekly volume per muscle

**Constants** (exported from `lib/programming/rules.ts`; Today's weekly review reads the same):
`LOW_WEEKLY_SETS = 4`, `HIGH_WEEKLY_DIRECT_SETS = 28`, `SECONDARY_SET_CREDIT = 0.5`.

When the program's exercises carry muscle-level data (the app always passes it), volume is
judged **per muscle**, never summed across a coarse group such as "legs":

- **High:** more than 28 **direct** sets/week for one muscle (sets of exercises where it is
  a primary mover) → flagged as high-end volume that may be hard to recover from.
- **Low:** under 4 **fractional** sets/week for a muscle that has direct work — direct sets
  plus half of every set in which it is a secondary mover → flagged as possibly low if
  hypertrophy of that muscle is a priority. Counting synergist sets at half credit keeps a
  muscle trained mostly through compounds (e.g. glutes via squats and hinges plus a few
  hip-thrust sets) from being called under-trained.

Legacy callers that only pass muscle *groups* keep the original behavior: direct sets
summed per group against the same thresholds.

**Evidence basis:** a systematic review/meta-regression of 15 studies found each
additional weekly set associated with a small increase in hypertrophy (a "graded, not
sharply stepped" dose-response); a systematic review of trained young men found no
significant difference in quadriceps/biceps growth between 12–20 vs. >20 weekly sets,
suggesting returns flatten somewhere in that range for many muscles; the largest
dose-response meta-regression to date (Pelland et al., 67 studies) found growth rising
with weekly sets per muscle along a diminishing-returns curve, with data sparse above
about 25 sets, and found that counting indirect sets as half a set predicted outcomes
better than counting them as zero or as full sets — which is why the low-volume check uses
fractional sets. FGPOWER's thresholds are set conservatively inside the range this
literature actually supports (see `training-volume` on `/app/science` for full
citations) — they are a sanity check, not a claimed optimum.

#### Muscle credit map (P02)

Direct and secondary credit come from the exercise-to-muscle map (`ExerciseMuscle`, seeded
from `prisma/seed-data/exercises.generated.json`: `primaryMuscles` = 1 set,
`secondaryMuscles` = 0.5). The program analysis, Today's weekly review, the builder's volume
strip, Progress and the exercise page all read the same rows.

P02: squats, leg presses, hack squats, lunges, split squats and step-ups (movement patterns
`squat` and `lunge`), hip thrusts and glute bridges give the **hamstrings no credit**. The
basis is MRI work on squats, leg presses and hip thrusts that found no hamstring growth;
lunges, split squats and step-ups follow by pattern. So none of those exercises lists
`hamstrings` as a secondary muscle (an exercise whose source names the hamstrings as its
prime mover keeps them as primary). Hinges, deadlifts, kickbacks, reverse
hyperextensions and supermans keep their hamstring credit. Enforced by
`prisma/seed-data/muscle-credit.test.ts`.

The muscle fields are hand-fixed in the catalog: `scripts/build-exercise-catalog.mjs` keeps
`primaryMuscles` and `secondaryMuscles` for existing slugs on a rebuild (`HAND_FIXED_FIELDS`),
and `prisma/seed.ts` recreates each exercise's muscle rows from the file on every seed, so a
change to the file reaches the database on the next deploy without a migration. The rest of
the map (calves and adductors on squats, the deltoid heads) has not been audited against P02
yet.

#### Weekly review against the plan

Today's "Séries por músculo" (Monday and Tuesday) and the weekly e-mail judge last week's
working sets per muscle against the program it was trained under
(`src/lib/training/week-review.ts`). The plan is the program's weekly sets per muscle counted
exactly as rule 1 counts them (`plannedWeeklySets`: direct plus half credit, scaled by
sessions per week over days).

**Constants:** `UNDER_PLAN_SHARE = 0.2`, `UNDER_PLAN_MIN_SETS = 2`,
`GD_FULL_VOLUME_FROM_WEEK = 3`.

- **Which muscles are listed:** every muscle that got a set, plus, when a plan applies, every
  muscle the program trains directly (at least one planned direct set). A muscle the program
  only assists is listed only when it got a set and is never flagged against the plan.
  Nothing is cut: flagged muscles come first.
- **Nenhuma série:** a muscle the program trains directly with no set at all last week.
- **Abaixo do plano:** at least 2 sets **and** at least 20% under the planned fractional sets
  (rounded to half a set). One skipped set never flags.
- **Abaixo de 4 / acima de 28 diretas:** the references above (low also when the muscle has
  only assisting sets but the program trains it directly).

**When the plan is compared.** The set table is the week's prescription only where no week
note cuts it. So the full comparison runs only for a GD block from its program week 3 on
(weeks 1–2 cut sets in the note) or a program with no weekly guidance at all (a user-built
plan, from week 1). Every other program gets only the "nenhuma série" flag: other templates
taper or cut sets in their notes, and a program whose frequency differs from its day count
(A/B at 3×/week) has real weeks that are ABA or BAB, never the planned average. No comparison
at all in a deload or test week, an entry week, a week judged by another program, or the week
a program was activated after its Monday.

When the week was short of workouts, the one-line summary counts the muscles instead of
listing them ("Abaixo do plano: 6 músculos (faltaram 2 treinos)").

### 2. Total working sets per session

**Constant:** `HIGH_SESSION_WORKING_SETS_THRESHOLD = 30`.

If a single day's total prescribed working sets (summed across every exercise) exceeds
30, FGPOWER flags that the session may be difficult to recover from in one sitting —
matching the spec's own worked example ("this workout contains 31 working sets").

### 3. Duplicate / very similar movement patterns

**Constant:** `SIMILAR_MOVEMENT_MIN_COUNT = 3`.

If a single day contains 3 or more exercises sharing the same `movementPattern` (e.g.
three separate horizontal-push variants), FGPOWER flags the redundancy and names the
specific exercises involved, so the user can judge whether that's intentional
specialization or accidental duplication.

### 4. Consecutive lower-body-heavy sessions

**Constants:** `HEAVY_LOWER_COMPOUND_SETS = 4`, `LIGHT_DAY_MIN_RIR = 3`.

A day is "lower-body heavy" only if its **COMPOUND** `LEGS`/`GLUTES`-primary work pushed at
a working intensity (`rirTarget < 3`; a technique/deload day sits at RIR ≥ 3) sums to 4 or
more sets — isolation (leg curls, calf raises) and light technique days don't count. Two
heavy days are flagged only when their **planned weekdays** are back-to-back on the calendar
(`UserProgramDay.weekday`, wrapping Sunday↔Monday), never merely adjacent in `dayIndex`. A
plan with no fixed weekdays (an A/B rotation, or a draft before activation) is not judged for
adjacency. Weekly volume (§1) is scaled by sessions ÷ days so a plan that repeats its days
reports its real weekly sets.

### 5. No horizontal pulling movement

If a program includes at least one pulling movement (`horizontal-pull` or
`vertical-pull` in its `movementPattern`) but **none** of them are `horizontal-pull`
specifically (i.e., the only pulling is lat pulldowns/pull-ups with no rowing movement),
FGPOWER flags the missing horizontal-pull pattern — matching the spec's worked example
verbatim.

### 6. Pushing with no pulling at all

If a program has pushing movements (`horizontal-push` or `vertical-push`) but **no** pulling
movement anywhere (`horizontal-pull` and `vertical-pull` both absent), FGPOWER flags that the
back is left untrained. This is the honest limit of the no-equipment home plans until a band
row / anchored pulldown is added to them.

## What is deliberately *not* a rule

- **No rule fires purely on exercise *count*.** A day with many light, low-set
  accessory exercises and a day with few, high-set compound exercises are judged on
  actual set volume, not how many rows appear in the builder.
- **No rule compares against another user's program**, and no rule uses any AI model —
  every input is the program's own structure (sets, muscle groups, movement patterns,
  day order), read directly from the database.
- **No rule silently changes anything.** `analyzeProgram()` is pure and read-only; it
  returns a list of `{code, severity, messageEn, messagePt}` objects for the UI to
  render — it never mutates the program.

## Where thresholds could be revisited

These constants are intentionally centralized at the top of `rules.ts` specifically so
they can be tuned as FGPOWER's evidence base grows or as user feedback surfaces false
positives/negatives — they are not meant to be treated as immutable. Any change should
cite the specific evidence (see `docs/SCIENCE_METHOD.md` for the verification process)
that justifies the new number, and should come with an updated/added unit test in
`rules.test.ts` demonstrating the new boundary behavior.

## Progressive overload (a related, separately-documented engine)

The progressive-overload suggestion engine (`src/lib/training/progression.ts`) is
governed by the same "deterministic, never silently mutates" philosophy but answers a
different question — *should this specific exercise's load increase next session* rather
than *is this program's overall structure reasonable*. See the inline documentation in
that file and the `double-progression` / `rir` pages under `/app/science` for its
reasoning; it is unit-tested in `progression.test.ts`.

### Loads follow the equipment (P18)

The engine never adds a fixed number of kilos. Each exercise moves along the loads its
equipment actually has (`src/lib/training/load-grid.ts`):

| How the load goes on (`LoadKind`, from `src/lib/exercises/gear.ts`) | Next load | Default |
|---|---|---|
| Dumbbells (`DUMBBELL`) | the next dumbbell on the rack | 1 kg apart up to 10 kg, then 2 kg |
| Kettlebells / medicine balls | the next one there is | 4 kg apart / 1 kg to 10 kg, then 2 kg |
| Pin-loaded machine (`STACK`), cable (`CABLE`) | one more plate of the stack | 5 kg |
| Bar, Smith, trap bar, two-sided plate machine (`BARBELL`, `PLATE_MACHINE`) | a pair of the smallest plates | 2 × 2,5 kg |
| T-bar / lying T-bar, belt, a plate in the hands (`PLATE_ONE_SIDE`, `BODYWEIGHT` extra load) | one smallest plate | 2,5 kg |
| Bands, cardio, rollers, assisted machines (`NONE`) | never moved in kg | — |

The defaults are the common Brazilian commercial gym; the user changes them in
Settings → Minha academia (Profile `dumbbellScheme`, `stackStepKg`, `cableStepKg`,
`smallestPlateKg`, `kettlebellStepKg`) and per exercise ("Este aparelho sobe de…",
`ExerciseLoadStep`); a program row's own step (builder) sits in between
(`src/lib/training/exercise-load.ts`). Warm-ups and the ease-back after a break snap to
the same grid.

Because a plate can be a large share of a light load, double progression checks the jump
before suggesting it (P18 of the GD synthesis; ACSM 2009 describes increases as ~2–10%):
with Epley at the same reps in reserve, if the next load would put the sets below the
bottom of the range, it first asks for more reps at the current load — as many as make
the new load land in the range, capped by `extendedRepCap` (25; 30 for calves and
lateral raises; never past ~2× the range's top) — and suggests the jump once they are
done (or once the cap is reached, with a "volte para …" fallback). A load is too heavy
for the range (`loadVerdict` in `src/lib/training/next-load.ts`) when most of its sets
(two or more) fell below the range, or one set fell 2+ reps short with the mean also under
the range (a timed hold's seconds use only the first clause). Then the advice is one step
back (`kind: "decrease"`), loaded holds and belt loads included; a step earned only by the
single deep miss is skipped when it is more than 10% of the load. A single set one rep
short holds the load ("complete N reps").

Different loads in one session (a pyramid, a top set and back-offs, a cut after a missed
set) are judged load by load. The working load is the heaviest load whose sets held the
range; each row keeps its own load and is never raised above it (`rowLoadsKg`, the per-row
ghost in the set table), and a heavier load that proved too heavy sends the advice back to
the working load. The way up has three stages: repeat the loads and add reps; once every
set reaches the top of the range, the working load in every set; then the next load. Such
a session never earns an increase directly. Deload and ease-back keep each row's own load
(or ~90% of it) the same way.

Equipment availability uses the same map: `exerciseGear` lists the apparatus an exercise
can be done on (anyOf), Profile `missingGear` holds what the user's gym lacks, and
stand-ins (`getAlternatives`), the workout's "Não tenho este aparelho" and the program's
"Ajustar à minha academia" never offer an exercise whose every option is missing.

## Motivation: what keeps people training, and what we never do

FGPOWER's habit features follow the same brand as the programs: they must never push
someone to train while fatigued, reward junk volume, or nag. These are product rules
(approved 2026-09-27), not heuristics — a change needs the owner's sign-off.

### What the app does

- **Weekly streak, never a daily one** (`src/lib/training/streak.ts` `weeklyStreak`, the
  only streak rule; rows built by `src/lib/data/streak-weeks.ts` for Today and the workout
  summary alike). A week counts when its target was met — the program's week (its days
  with exercises, or its frequency when it repeats days), capped at the days left in a
  Thursday–Sunday entry week; the profile's days per week without a program. A planned
  **deload week counts with any workout** in it (the week's guidance says so). **One missed
  week is forgiven per 8 weeks of streak**, so a sick week or a trip doesn't erase months.
  Rest days never "break" anything.
- **Neutral progress copy.** Today shows "4 SEMANAS SEGUIDAS · RECORDE 6" and, from
  Thursday, "Faltam 2 treinos para manter a sequência" — only when the count fits the days
  left at the plan's spacing and is 2 at most (`src/lib/training/streak-nudge.ts`: a number
  that takes back-to-back sessions to reach would push cramming), and "para esta semana
  contar" when a free week would cover a miss. Nothing is shown when there is no streak.
  The training-day push's "Faltam N treinos para a semana contar" follows the same rule.
- **Rest is part of the plan.** After a workout, or on a day that isn't one of the user's
  training days while the week is on track, Today says "Descanso hoje — próximo: Sessão B
  na segunda", with an outline "Treinar mesmo assim" (`upcomingWorkout` in
  `src/lib/training/day-rotation.ts`). A user who is behind is offered today, never pushed
  into doubling up after a workout already done today. A new week never repeats the session
  just trained: after the plan's first day, or any workout the day before the new week (a
  Sunday catch-up), it continues the sequence by default (`weekStartChoice`).
- **Welcome back, not "you missed".** From 10 days without training Today suggests
  starting at ~90% of the loads with one more rep in reserve, linking the deload science.
- **The program's week is visible** (`src/lib/training/week-guidance.ts`): "SEMANA 5 DE 13 ·
  RIR ALVO 1" with the week's instructions on Today and in the workout. Deload and test
  weeks are named as such. The week's RIR **moves** each exercise's own target rather than
  replacing it (`weekRirTarget`): every exercise shifts by the same step — this week's RIR
  minus the program's baseline, the lower median of its non-deload weeks — so the program's
  differences between exercises stay, and the result never goes below the exercise's floor:
  **RIR 1 for anything** (the wave never prescribes failure; "last set to failure" stays in
  the week's instructions), **RIR 2 for free-weight compounds** ("pesos livres nunca à
  falha"), or the exercise's own "mín. RIR N" note — unless the program itself asks for
  less. Lighter weeks raise targets to RIR 4 at most; timed holds keep their own. GD 1's
  week 5 (RIR 1, baseline 2): bench 3 → 2, machine compounds 2.5 → 1.5, isolations 2 → 1 —
  what the week's note prescribes. The workout's advice and the summary's "Na próxima"
  judge the sets by that same target (`getSessionRirTargets`).
- **Records are rare and real** (`src/lib/training/personal-records-core.ts`): a first time
  is a baseline, never a record; load, estimated 1RM (≤ 10 reps) and reps at a load already
  used — never session volume. The workout marks a set that beats one with a square "PR"
  and a 30 ms vibration, by the same rules.
- **Milestones are sparse and private**: the 10th/25th/50th/100th workout and a completed
  block. They are never posted anywhere unless the user shares them.
- **Finishing a workout publishes it, at your visibility** (`src/lib/social/publish.ts`
  `publishOnFinish`, called from `src/lib/workouts/finish-hooks.ts`; product decision 10,
  approved 2026-09-27). The session carries the profile's sharing default from the moment it
  starts; new profiles default to **followers-only** (`Profile.defaultWorkoutVisibility =
  FOLLOWERS`), and a session you mark **private** is never published. Lowering your default
  affects future workouts only — existing rows were not backfilled. Pinned by
  `src/lib/social/publish.integration.test.ts`.
- **A fresh start each Monday**: on Monday and Tuesday Today closes out last week (workouts
  of the target, streak, records dated by their workout, sets per muscle judged as §1 judges
  them — low under 4 fractional sets where the muscle has direct work, high over 28 direct
  sets — and the new week's note), dismissible for the week.
- **"Por quê?" links** go from every nudge to the science behind it.

### What the app never does

- No daily streaks, no "don't break the chain" pressure on rest days.
- No loss-aversion or guilt copy ("você vai perder…", "não desista", countdowns to losing
  a streak, red warnings on missed days).
- No leaderboards, no tonnage/volume badges, no badge walls, no rewards for extra sets.
- No feed exposure beyond the visibility you chose: a workout you set to **private** is
  never published, and records, milestones and body data are never auto-posted. (Finishing
  a workout *does* publish the workout itself, at your chosen visibility — see "What the app
  does" above.)
- Reminders (a later batch) at most **1 a day and 3 a week**, and **never on rest or deload
  days**.
