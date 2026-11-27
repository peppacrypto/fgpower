import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * POST /api/push/subscriptions against the real local Postgres: a renewal
 * after the server's VAPID key changed (`renew`) is saved only in the place of
 * a row this account already has for this device, and lifts no pause; a
 * plain POST (the switch, the post-workout ask) is an opt-in, as before.
 */

const TAG = `push-sub-${Date.now()}`;
const USER = `${TAG}-u`;
const OTHER = `${TAG}-other`;
/** An account with no finished workout yet (its device row came from a test, or from before the rule). */
const NEWBIE = `${TAG}-newbie`;
let signedInAs = USER;
vi.mock("@/lib/auth/require-user", () => ({
  requireUserOrThrow: async () => ({ id: signedInAs }),
}));

const { prisma } = await import("@/lib/db");
const { POST } = await import("./route");

const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/${TAG}-${name}`;
const subscription = (name: string) => ({
  endpoint: endpoint(name),
  expirationTime: null,
  keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
});
const post = (body: object) =>
  POST(new Request("http://localhost/api/push/subscriptions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const row = (userId: string, name: string) =>
  prisma.pushSubscription.create({ data: { userId, endpoint: endpoint(name), p256dh: "C".repeat(87), auth: "c".repeat(22), failureCount: 3 } });
const endpointsOf = async (userId: string) =>
  (await prisma.pushSubscription.findMany({ where: { userId }, orderBy: { endpoint: "asc" } })).map((d) => d.endpoint);
const PAUSED_AT = new Date("2026-11-20T12:00:00.000Z");
const pause = () => prisma.reminderPreference.findUniqueOrThrow({ where: { userId: USER }, select: { pausedAt: true, pausedReason: true, resumedAt: true } });

beforeAll(async () => {
  vi.stubEnv("PUSH_TRANSPORT", "");
  vi.stubEnv("VAPID_PUBLIC_KEY", "BExamplePublicKey");
  vi.stubEnv("VAPID_PRIVATE_KEY", "examplePrivateKey");
  vi.stubEnv("VAPID_SUBJECT", "mailto:admin@fgpower.monster");
  for (const id of [USER, OTHER]) {
    await prisma.user.create({ data: { id, name: id, email: `${id}@fgpower.test`, emailVerified: true } });
    // Push opens after the first finished workout.
    await prisma.workoutSession.create({ data: { userId: id, name: "Sessão A", status: "COMPLETED", finishedAt: new Date() } });
  }
  await prisma.user.create({ data: { id: NEWBIE, name: NEWBIE, email: `${NEWBIE}@fgpower.test`, emailVerified: true } });
});
beforeEach(async () => {
  signedInAs = USER;
  await prisma.pushSubscription.deleteMany({ where: { userId: { in: [USER, OTHER, NEWBIE] } } });
  await prisma.reminderPreference.upsert({
    where: { userId: USER },
    create: { userId: USER, pausedAt: PAUSED_AT, pausedReason: "IGNORED" },
    update: { pausedAt: PAUSED_AT, pausedReason: "IGNORED", resumedAt: null },
  });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.user.deleteMany({ where: { id: { in: [USER, OTHER, NEWBIE] } } });
  await prisma.$disconnect();
});

describe("a renewal", () => {
  it("is judged by the row it replaces, not by the first-workout rule that a new opt-in still meets", async () => {
    signedInAs = NEWBIE;
    expect((await post({ subscription: subscription("newbie") })).status).toBe(409);
    await row(NEWBIE, "newbie-old");
    const res = await post({ subscription: subscription("newbie"), replaces: endpoint("newbie-old"), renew: true });
    expect(res.status).toBe(200);
    expect(await endpointsOf(NEWBIE)).toEqual([endpoint("newbie")]);
  });

  it("takes the place of the row this account has for the device, and leaves a pause as it is", async () => {
    await row(USER, "old");
    const res = await post({ subscription: subscription("new"), replaces: endpoint("old"), renew: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, devices: 1 });
    const devices = await prisma.pushSubscription.findMany({ where: { userId: USER } });
    expect(devices.map((d) => [d.endpoint, d.p256dh, d.failureCount])).toEqual([[endpoint("new"), "B".repeat(87), 0]]);
    expect(await pause()).toEqual({ pausedAt: PAUSED_AT, pausedReason: "IGNORED", resumedAt: null });
  });

  it("with no such row (turned off from another device, or dropped by housekeeping) is refused: 409, nothing saved", async () => {
    const res = await post({ subscription: subscription("new"), replaces: endpoint("gone"), renew: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "not-subscribed" });
    expect(await endpointsOf(USER)).toEqual([]);
    // Nor with nothing named to replace.
    expect((await post({ subscription: subscription("new"), renew: true })).status).toBe(409);
    expect(await endpointsOf(USER)).toEqual([]);
  });

  it("of a device another account subscribed is refused, and that account's row stays", async () => {
    await row(OTHER, "old");
    const res = await post({ subscription: subscription("new"), replaces: endpoint("old"), renew: true });
    expect(res.status).toBe(409);
    expect(await endpointsOf(USER)).toEqual([]);
    expect(await endpointsOf(OTHER)).toEqual([endpoint("old")]);
  });

  it("sent twice (the first answer was lost) is saved once", async () => {
    await row(USER, "old");
    const body = { subscription: subscription("new"), replaces: endpoint("old"), renew: true };
    expect((await post(body)).status).toBe(200);
    const again = await post(body);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ ok: true, devices: 1 });
    expect(await endpointsOf(USER)).toEqual([endpoint("new")]);
    expect((await pause()).pausedAt).toEqual(PAUSED_AT);
  });
});

describe("a plain POST (a tap on the switch)", () => {
  it("is an opt-in: saved with no earlier row, and it lifts a pause", async () => {
    const res = await post({ subscription: subscription("new") });
    expect(res.status).toBe(200);
    expect(await endpointsOf(USER)).toEqual([endpoint("new")]);
    const after = await pause();
    expect(after.pausedAt).toBeNull();
    expect(after.resumedAt).not.toBeNull();
  });

  it("replaces the row it names (the worker's pushsubscriptionchange), still an opt-in", async () => {
    await row(USER, "old");
    expect((await post({ subscription: subscription("new"), replaces: endpoint("old") })).status).toBe(200);
    expect(await endpointsOf(USER)).toEqual([endpoint("new")]);
    expect((await pause()).pausedAt).toBeNull();
  });
});
