import "dotenv/config";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

/**
 * POST /api/workout/rest-alert against the real local Postgres: the answer to
 * a scheduled rest carries the server's current push key, which is how a
 * workout page left open across a VAPID key change learns its subscription
 * has to be renewed (the page's half: rest-notification.ts).
 */

const USER = `rest-alert-${Date.now()}-u`;
const ENDPOINT = `https://fcm.googleapis.com/fcm/send/${USER}`;
vi.mock("@/lib/auth/require-user", () => ({ requireUserOrThrow: async () => ({ id: USER }) }));

const { prisma } = await import("@/lib/db");
const { restAlerts } = await import("@/lib/push/rest-alert");
const { POST } = await import("./route");

let sessionId = "";
const post = (seq: number, endpoint = ENDPOINT) =>
  POST(
    new Request("http://localhost/api/workout/rest-alert", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ seq, sessionId, endpoint, inMs: 90_000, kind: "rest", next: "Série 2 · Supino reto" }),
    }),
  );

beforeAll(async () => {
  vi.stubEnv("PUSH_TRANSPORT", "");
  vi.stubEnv("VAPID_PUBLIC_KEY", "BCurrentPublicKey");
  vi.stubEnv("VAPID_PRIVATE_KEY", "examplePrivateKey");
  vi.stubEnv("VAPID_SUBJECT", "mailto:admin@fgpower.monster");
  await prisma.user.create({ data: { id: USER, name: USER, email: `${USER}@fgpower.test`, emailVerified: true } });
  await prisma.pushSubscription.create({ data: { userId: USER, endpoint: ENDPOINT, p256dh: "B".repeat(87), auth: "a".repeat(22) } });
  sessionId = (await prisma.workoutSession.create({ data: { userId: USER, name: "Sessão A" }, select: { id: true } })).id;
});
afterAll(async () => {
  // Nothing left to fire after the run.
  restAlerts.cancel(USER, Number.MAX_SAFE_INTEGER);
  vi.unstubAllEnvs();
  await prisma.user.deleteMany({ where: { id: USER } });
  await prisma.$disconnect();
});

it("a scheduled rest answers with the server's current push key", async () => {
  const res = await post(1);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ scheduled: true, key: "BCurrentPublicKey" });
  expect(restAlerts.pending(USER)).toBe(true);
});

it("a device the account didn't subscribe is told so, as before (404, no key needed: nothing to renew)", async () => {
  const res = await post(2, `${ENDPOINT}-other`);
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "not-subscribed" });
});
