# Release safety & rollback runbook

FGPOWER deploys on Railway. Database migrations run as the service's
`preDeployCommand` (`npx prisma migrate deploy`) in a separate step **before** the
new container starts (see `README.md` → Deployment). That ordering is safe for a
forward deploy, but it is exactly what makes some releases unsafe to roll back:
after the migration runs, the schema is ahead of any older image you might roll
back to.

## Roll-forward only: 95e3c69 and everything after it

**Do not use Railway's "Rollback to previous deploy" to recover from an incident
on 95e3c69 or any later release.** The image boots, `prisma migrate status`
reports "up to date", and then requests fail at runtime — the worst kind of
failure to discover during an incident.

Two independent reasons:

1. **Irreversible enum values.** These migrations run `ALTER TYPE … ADD VALUE`,
   which Postgres cannot reverse and `prisma migrate` has no down step for. Once a
   row carries the new value, an older generated Prisma client throws
   `P2023 "Value '…' not found in enum"` the moment it reads that row:

   | Migration | Enum value | A read that crashes on the old client |
   | --- | --- | --- |
   | `20260926120000_training_goal_fat_loss` | `TrainingGoal.FAT_LOSS` | any template/enrollment read selecting `goal` |
   | `20260929100000_social_core` (Batch 5 / 95e3c69) | `NotificationType.WORKOUT_MILESTONE` | `getNotifications` (`src/lib/data/social/notifications.ts`) |
   | `20261003120000_mobility_goal_and_style` (mobility track) | `TrainingGoal.MOBILITY`, `TrainingStyle.MOBILITY` | any template/enrollment read selecting `goal`/`style` |
   | `20261010120000_yoga_goal_and_style` (yoga track) | `TrainingGoal.YOGA`, `TrainingStyle.YOGA` | any template/enrollment read selecting `goal`/`style` |
   | `20261011120000_calisthenics_goal_and_style` (calisthenics) | `TrainingGoal.CALISTHENICS_SKILL`, `TrainingStyle.CALISTHENICS` | any template/enrollment read selecting `goal`/`style` |

   The earliest image that tolerates today's production schema is the
   calisthenics release (`20261011120000_*`). Anything older crashes on live data.

2. **Security sweep.** Batch 5 (95e3c69) added per-page `requireAdmin` gates, the
   better-auth route allowlist that closed the `/update-user` hole, and
   banned-user filtering. Rolling back past it silently reopens all three.

## If a release is bad: roll forward, do not roll back

1. **Stop the bleeding without a rollback.** If the regression is a specific
   feature, disable it with the existing env/flag mechanism (e.g.
   `CLEANUP_HIDE_TOKENS`-style hide lists, feature env vars) and redeploy — this
   keeps the current schema and keeps the security fixes.
2. **Fix forward.** Branch from the current `main`, make the correction, and ship
   a new release the normal way: `! bash scripts/deploy-prod.sh` (deploys the
   `web` service and reseeds). Migrations apply via the pre-deploy command as
   usual.
3. **If the bad change was itself a migration**, write a new, additive,
   corrective migration (never edit or delete a migration that has run in prod).
   Enum values cannot be removed — if a value was added in error, stop writing it
   and leave the dead value in place.
4. **Only if forward is impossible and data permits**, a true rollback requires
   first restoring the database to a snapshot from *before* the migration ran
   (Railway Postgres backup), then rolling the image back. Treat this as data
   loss for everything written since the snapshot and get owner sign-off.

## Going forward: expand / contract for enum-like kinds

New enum values are roll-forward-only by the same mechanism above. Before adding
one, prefer a rollback-safe shape:

- **Store open-ended "kind" fields as `TEXT`**, not a Postgres enum, when new
  values are expected over time (notification kinds, goals, styles). An old client
  reads an unknown `TEXT` value without throwing; validate the allowed set in
  application code instead.
- If a real enum is unavoidable, **ship the reader before the writer**: release
  the code that *handles* the new value (and the migration that adds it) first,
  let it bake, and only in a later release start *writing* rows with it. Then the
  intermediate release is a safe rollback target.
- Every new `ALTER TYPE … ADD VALUE` must be added to the registry in
  `src/lib/release-safety.test.ts` and listed in the table above. The test fails
  until both are done — that is the reminder to re-read this runbook and accept
  that the release becomes a new roll-forward-only floor.

## Rotating secrets

Every value in the production environment may have to be rotated at once (the
hosting provider's disclosure of 2026-10-21 is the reason this section exists).
Values are never echoed: generate them into shell variables and set them with
`railway variable set "K=$VAR" -p <project> -s <service> -e <env> --skip-deploys`,
then deploy with `scripts/deploy-prod.sh` (it takes the pre-deploy backup).
Do it at a moment when nobody is mid-workout (a deploy drops pending rest
alerts) and outside 07:00–11:00 São Paulo (the weekly digest window).

What each value does when it changes:

| Variable | Effect of a new value |
| --- | --- |
| `CRON_SECRET` | Nothing visible: the in-process scheduler and the cron route read the same process env. |
| `LINK_SIGNING_SECRET` | Links already sent (notifications in the tray, digest e-mails) stop being recognised: they still open Today, untracked; an old unsubscribe link shows "Link inválido ou expirado" with a way to Settings. No grace period on purpose: the old key is the leaked one. Set it explicitly, or it falls back to `BETTER_AUTH_SECRET`. |
| `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` | Nothing, if the new key is set before the old one is deleted. |
| `BETTER_AUTH_SECRET` | Every session ends at once (cookies are signed with it; nothing in the database depends on it). The next page asks to sign in again and returns to where the user was; sets typed offline are sent after signing in. A Google sign-in mid-redirect fails once. |
| `VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY` | Each subscribed device renews itself the next time the app is opened (`PushKeyHeal`, `renewPushSubscription`): no prompt, the opt-in row is the proof. Until then, pushes to that device are rejected and logged as `[push] rejected`. Check that the pair matches before setting it. |
| `GOOGLE_CLIENT_SECRET` | Nothing, if a second secret is added in the Google console first and the old one is deleted after the deploy. |
| Database password | The app holds its pool for the life of the process; `scripts/backup-prod.sh` uses the Postgres container's own `DATABASE_URL`, so restart the Postgres service after the change or the next deploy aborts at its backup. |

Order:

1. Ship the code that heals push subscriptions (done in 2026-11). Check that a
   subscribed phone still gets the end-of-rest notification.
2. Generate locally: `openssl rand -base64 32` for `BETTER_AUTH_SECRET`,
   `CRON_SECRET` and `LINK_SIGNING_SECRET`; `npx web-push generate-vapid-keys`
   for the pair (keep `VAPID_SUBJECT`).
3. Invisible ones, one deploy: `CRON_SECRET`, `LINK_SIGNING_SECRET`, the Resend
   values. Check the boot line (scheduler on), a reminders heartbeat within
   about 6 minutes, no `tick answered 401`.
4. Visible ones, one deploy: `BETTER_AUTH_SECRET`, the VAPID pair, the new
   `GOOGLE_CLIENT_SECRET`. Check: sign in with Google; open the app on a phone
   with notifications on; a short rest with the phone locked notifies; no
   `[push] rejected` line for that device afterwards. Then delete the old Google
   secret.
5. Database password last, alone, at a quiet hour: change it on the Postgres
   service, point the web service's `DATABASE_URL` at it, deploy, restart the
   Postgres service, then run `scripts/backup-prod.sh` once to prove backups
   still work.
6. For a week, `[push] rejected` lines should stop once each device has opened
   the app; any left are devices nobody opens, removed by housekeeping.
