import { afterEach, describe, expect, it, vi } from "vitest";
import { pushDeviceKey } from "@/lib/push/device-key";
import {
  PUSH_CHANGED_EVENT,
  PUSH_RENEW_KEY,
  deviceKeyOf,
  disablePush,
  enablePush,
  healPushKey,
  isThisDeviceSubscribed,
  pushNeedsRenewal,
  renewPushSubscription,
} from "./push-client";

/** A browser whose worker registration holds `endpoint` (or no subscription). */
function browserWith(endpoint: string | null) {
  vi.stubGlobal("navigator", {
    serviceWorker: {
      getRegistration: async () => ({
        pushManager: { getSubscription: async () => (endpoint ? { endpoint } : null) },
      }),
    },
  });
}

afterEach(() => vi.unstubAllGlobals());

const FCM = "https://fcm.googleapis.com/fcm/send/dQw4w9WgXcQ:APA91bE-abc_123";
const APPLE = "https://web.push.apple.com/QGr2x0mJ6Z4-sample/token";

describe("which device this browser is", () => {
  it("the browser's key is the server's key (SHA-256 of the endpoint, base64url)", async () => {
    for (const endpoint of [FCM, APPLE, "https://updates.push.services.mozilla.com/wpush/v2/gAAAAA=="]) {
      expect(await deviceKeyOf(endpoint)).toBe(pushDeviceKey(endpoint));
    }
    expect(pushDeviceKey(FCM)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("only this browser's own subscription counts — not one the account no longer has, or another account's", async () => {
    const accountDevices = [pushDeviceKey(FCM)];
    browserWith(FCM);
    expect(await isThisDeviceSubscribed(accountDevices)).toBe(true);
    // A subscription left on this browser (turned off from another device, or another account's).
    browserWith(APPLE);
    expect(await isThisDeviceSubscribed(accountDevices)).toBe(false);
    browserWith(null);
    expect(await isThisDeviceSubscribed(accountDevices)).toBe(false);
    browserWith(FCM);
    expect(await isThisDeviceSubscribed([])).toBe(false);
  });
});

/** A VAPID public key as the server hands it out (65 bytes, base64url). */
const vapidKey = (fill: number) => Buffer.from(new Uint8Array(65).fill(fill)).toString("base64url");
const OLD_KEY = vapidKey(1);
const NEW_KEY = vapidKey(2);
const SUBSCRIPTIONS = "/api/push/subscriptions";

type Answer = () => Response | Promise<Response>;
const answer =
  (status: number, body: object = {}): Answer =>
  () =>
    new Response(JSON.stringify(body), { status });
const saved = answer(200, { ok: true, devices: 1 });

interface FakeSubscription {
  endpoint: string;
  options: { userVisibleOnly: boolean; applicationServerKey: ArrayBuffer | null };
  toJSON(): { endpoint: string; expirationTime: null; keys: { p256dh: string; auth: string } };
  unsubscribe(): Promise<boolean>;
}

/**
 * A browser with the whole push stack: the permission, a worker registration,
 * its one subscription (made with `key`; null: a key that can't be read), the
 * renewal marker in localStorage and the server behind fetch.
 */
function pushBrowser(o: {
  permission?: NotificationPermission;
  subscription?: { endpoint: string; key: string | null } | null;
  registered?: boolean;
  marker?: string;
  online?: boolean;
  unsubscribes?: () => Promise<boolean>;
  server?: Answer;
}) {
  const storage = new Map<string, string>(o.marker ? [[PUSH_RENEW_KEY, o.marker]] : []);
  const state = {
    subscription: null as FakeSubscription | null,
    /** What the next subscribe() does instead of subscribing. */
    refuseSubscribe: null as (() => never) | null,
    server: o.server ?? saved,
  };
  /** The marker as it stood each time a subscription was dropped. */
  const markerAtUnsubscribe: (string | null)[] = [];
  const events: string[] = [];
  let made = 0;

  const unsubscribe = vi.fn(async (endpoint: string): Promise<boolean> => {
    markerAtUnsubscribe.push(storage.get(PUSH_RENEW_KEY) ?? null);
    if (o.unsubscribes) return o.unsubscribes();
    if (state.subscription?.endpoint === endpoint) state.subscription = null;
    return true;
  });
  const makeSubscription = (endpoint: string, key: string | null): FakeSubscription => ({
    endpoint,
    options: { userVisibleOnly: true, applicationServerKey: key === null ? null : new Uint8Array(Buffer.from(key, "base64url")).buffer },
    toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } }),
    unsubscribe: () => unsubscribe(endpoint),
  });
  const subscribe = vi.fn(async (opts: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }): Promise<FakeSubscription> => {
    if (state.refuseSubscribe) state.refuseSubscribe();
    // As browsers do: no second subscription while one made with another key exists.
    if (state.subscription) throw new Error("InvalidStateError");
    made += 1;
    state.subscription = makeSubscription(
      `https://fcm.googleapis.com/fcm/send/made-${made}`,
      Buffer.from(opts.applicationServerKey).toString("base64url"),
    );
    return state.subscription;
  });
  const fetchFake = vi.fn(async (...request: [url: string, init: RequestInit]) => {
    void request;
    return state.server();
  });
  const requestPermission = vi.fn(async () => o.permission ?? "granted");
  if (o.subscription) state.subscription = makeSubscription(o.subscription.endpoint, o.subscription.key);

  const registration = { pushManager: { getSubscription: async () => state.subscription, subscribe } };
  class NotificationFake {
    static get permission() {
      return o.permission ?? "granted";
    }
    static requestPermission = requestPermission;
  }
  const win = new EventTarget();
  win.addEventListener(PUSH_CHANGED_EVENT, () => events.push(PUSH_CHANGED_EVENT));
  vi.stubGlobal("window", Object.assign(win, { PushManager: class {}, Notification: NotificationFake }));
  vi.stubGlobal("Notification", NotificationFake);
  vi.stubGlobal("navigator", {
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/141.0 Mobile Safari/537.36",
    maxTouchPoints: 5,
    onLine: o.online ?? true,
    serviceWorker: {
      getRegistration: async () => (o.registered === false ? undefined : registration),
      register: async () => registration,
      ready: Promise.resolve(registration),
    },
  });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  vi.stubGlobal("fetch", fetchFake);

  return {
    state,
    storage,
    events,
    markerAtUnsubscribe,
    unsubscribe,
    subscribe,
    requestPermission,
    fetch: fetchFake,
    tap: () => win.dispatchEvent(new Event("click")),
    /** The POSTs to the subscriptions route, as sent. */
    posts: (): unknown[] =>
      fetchFake.mock.calls
        .filter(([url, init]) => url === SUBSCRIPTIONS && init.method === "POST")
        .map(([, init]) => JSON.parse(String(init.body))),
  };
}

describe("renewing the subscription after the server's key changed", () => {
  it("made with the server's key: nothing to do, nothing dropped, nothing sent", async () => {
    const browser = pushBrowser({ subscription: { endpoint: FCM, key: NEW_KEY } });
    expect(await renewPushSubscription(NEW_KEY)).toBe("current");
    expect(browser.unsubscribe).not.toHaveBeenCalled();
    expect(browser.subscribe).not.toHaveBeenCalled();
    expect(browser.fetch).not.toHaveBeenCalled();
    expect(browser.storage.size).toBe(0);
  });

  it("a key that can't be read is no reason to re-subscribe; neither is no subscription at all", async () => {
    const unread = pushBrowser({ subscription: { endpoint: FCM, key: null } });
    expect(await renewPushSubscription(NEW_KEY)).toBe("current");
    expect(unread.unsubscribe).not.toHaveBeenCalled();
    const none = pushBrowser({ subscription: null });
    expect(await renewPushSubscription(NEW_KEY)).toBe("current");
    expect(none.subscribe).not.toHaveBeenCalled();
    expect(none.fetch).not.toHaveBeenCalled();
  });

  it("made with another key: notes the old endpoint, drops it, subscribes with the server's key and saves it in the old one's place", async () => {
    const browser = pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY } });
    expect(await renewPushSubscription(NEW_KEY)).toBe("renewed");
    // Written down BEFORE the old subscription goes: from there every step can be redone.
    expect(browser.markerAtUnsubscribe).toEqual([FCM]);
    expect(browser.subscribe).toHaveBeenCalledTimes(1);
    const options = browser.subscribe.mock.calls[0][0];
    expect(options.userVisibleOnly).toBe(true);
    expect(Buffer.from(options.applicationServerKey).toString("base64url")).toBe(NEW_KEY);
    expect(browser.posts()).toEqual([{ subscription: browser.state.subscription!.toJSON(), replaces: FCM, renew: true }]);
    expect(browser.state.subscription!.endpoint).not.toBe(FCM);
    expect(browser.storage.has(PUSH_RENEW_KEY)).toBe(false);
    expect(browser.events).toEqual([PUSH_CHANGED_EVENT]);
    // The permission was given once, by a tap: a renewal never asks.
    expect(browser.requestPermission).not.toHaveBeenCalled();
  });

  it("never asks for permission: not granted, or no worker registered, it does nothing", async () => {
    for (const permission of ["default", "denied"] as const) {
      const browser = pushBrowser({ permission, subscription: { endpoint: FCM, key: OLD_KEY } });
      expect(await renewPushSubscription(NEW_KEY)).toBe("skipped");
      expect(browser.requestPermission).not.toHaveBeenCalled();
      expect(browser.unsubscribe).not.toHaveBeenCalled();
      expect(browser.storage.size).toBe(0);
    }
    const unregistered = pushBrowser({ registered: false, marker: FCM });
    expect(await renewPushSubscription(NEW_KEY)).toBe("skipped");
    expect(unregistered.requestPermission).not.toHaveBeenCalled();
    expect(unregistered.fetch).not.toHaveBeenCalled();
  });

  it("the browser refuses to subscribe without a tap: the marker stays, and the next run goes on from it", async () => {
    const browser = pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY } });
    browser.state.refuseSubscribe = () => {
      throw new Error("NotAllowedError");
    };
    expect(await renewPushSubscription(NEW_KEY)).toBe("retry-on-tap");
    expect(browser.storage.get(PUSH_RENEW_KEY)).toBe(FCM);
    expect(browser.fetch).not.toHaveBeenCalled();
    expect(browser.events).toEqual([]);

    browser.state.refuseSubscribe = null;
    expect(await renewPushSubscription(NEW_KEY)).toBe("renewed");
    expect(browser.unsubscribe).toHaveBeenCalledTimes(1);
    expect(browser.posts()).toEqual([{ subscription: browser.state.subscription!.toJSON(), replaces: FCM, renew: true }]);
    expect(browser.storage.has(PUSH_RENEW_KEY)).toBe(false);
  });

  it("offline, a failed subscribe waits for the next load, not for a tap", async () => {
    const browser = pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY }, online: false });
    browser.state.refuseSubscribe = () => {
      throw new Error("AbortError");
    };
    expect(await renewPushSubscription(NEW_KEY)).toBe("failed");
    expect(browser.storage.get(PUSH_RENEW_KEY)).toBe(FCM);
  });

  it("the save fails (no network): the marker stays and the next run only saves again", async () => {
    const browser = pushBrowser({
      subscription: { endpoint: FCM, key: OLD_KEY },
      server: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    expect(await renewPushSubscription(NEW_KEY)).toBe("failed");
    expect(browser.storage.get(PUSH_RENEW_KEY)).toBe(FCM);
    expect(browser.events).toEqual([]);
    const fresh = browser.state.subscription!.endpoint;

    browser.state.server = saved;
    expect(await renewPushSubscription(NEW_KEY)).toBe("renewed");
    expect(browser.unsubscribe).toHaveBeenCalledTimes(1);
    expect(browser.subscribe).toHaveBeenCalledTimes(1);
    expect(browser.posts()).toHaveLength(2);
    expect(browser.posts()[1]).toMatchObject({ subscription: { endpoint: fresh }, replaces: FCM, renew: true });
    expect(browser.storage.has(PUSH_RENEW_KEY)).toBe(false);
  });

  it("signed out or the server failing: kept for the next run, the new subscription left in place", async () => {
    for (const status of [401, 500, 503]) {
      const browser = pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY }, server: answer(status) });
      expect(await renewPushSubscription(NEW_KEY)).toBe("failed");
      expect(browser.storage.get(PUSH_RENEW_KEY)).toBe(FCM);
      expect(browser.unsubscribe).toHaveBeenCalledTimes(1);
      expect(browser.state.subscription).not.toBeNull();
    }
  });

  it("the server has no opt-in of this account for this device (409): the new subscription is dropped, the marker too", async () => {
    const browser = pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY }, server: answer(409, { error: "not-subscribed" }) });
    expect(await renewPushSubscription(NEW_KEY)).toBe("not-mine");
    expect(browser.unsubscribe).toHaveBeenCalledTimes(2);
    expect(browser.state.subscription).toBeNull();
    expect(browser.storage.has(PUSH_RENEW_KEY)).toBe(false);
    // A page holding the old endpoint looks again and finds none.
    expect(browser.events).toEqual([PUSH_CHANGED_EVENT]);
    expect(await renewPushSubscription(NEW_KEY)).toBe("current");
    expect(browser.posts()).toHaveLength(1);
  });

  it("the old subscription can't be dropped: stops there, to try again on the next run", async () => {
    for (const unsubscribes of [async () => false, async () => Promise.reject(new Error("boom"))]) {
      const browser = pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY }, unsubscribes });
      expect(await renewPushSubscription(NEW_KEY)).toBe("failed");
      expect(browser.storage.get(PUSH_RENEW_KEY)).toBe(FCM);
      expect(browser.subscribe).not.toHaveBeenCalled();
      expect(browser.fetch).not.toHaveBeenCalled();
    }
  });

  it("two calls at once share one run", async () => {
    const browser = pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY } });
    const results = await Promise.all([renewPushSubscription(NEW_KEY), renewPushSubscription(NEW_KEY)]);
    expect(results).toEqual(["renewed", "renewed"]);
    expect(browser.unsubscribe).toHaveBeenCalledTimes(1);
    expect(browser.subscribe).toHaveBeenCalledTimes(1);
    expect(browser.posts()).toHaveLength(1);
  });

  it("pushNeedsRenewal: another key, or a renewal left unfinished", async () => {
    pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY } });
    expect(await pushNeedsRenewal(NEW_KEY)).toBe(true);
    pushBrowser({ subscription: null, marker: FCM });
    expect(await pushNeedsRenewal(NEW_KEY)).toBe(true);
    pushBrowser({ subscription: { endpoint: FCM, key: NEW_KEY } });
    expect(await pushNeedsRenewal(NEW_KEY)).toBe(false);
    pushBrowser({ subscription: { endpoint: FCM, key: null } });
    expect(await pushNeedsRenewal(NEW_KEY)).toBe(false);
    pushBrowser({ subscription: null });
    expect(await pushNeedsRenewal(NEW_KEY)).toBe(false);
  });
});

describe("the switch and an unfinished renewal", () => {
  it("turning it on finishes the renewal: the new subscription replaces the noted row, and the marker goes", async () => {
    const browser = pushBrowser({ subscription: null, marker: FCM });
    expect(await enablePush(NEW_KEY)).toEqual({ ok: true, devices: 1 });
    expect(browser.posts()).toEqual([{ subscription: browser.state.subscription!.toJSON(), replaces: FCM }]);
    expect(browser.storage.has(PUSH_RENEW_KEY)).toBe(false);
  });

  it("with no renewal pending it sends no `replaces`; a refused save keeps the marker", async () => {
    const plain = pushBrowser({ subscription: null });
    await enablePush(NEW_KEY);
    expect(plain.posts()).toEqual([{ subscription: plain.state.subscription!.toJSON() }]);

    const refused = pushBrowser({ subscription: null, marker: FCM, server: answer(500) });
    expect(await enablePush(NEW_KEY)).toEqual({ ok: false, reason: "failed" });
    expect(refused.storage.get(PUSH_RENEW_KEY)).toBe(FCM);
  });

  it("turning it off forgets the renewal", async () => {
    const browser = pushBrowser({ subscription: { endpoint: APPLE, key: NEW_KEY }, marker: FCM, server: answer(200, { ok: true, devices: 0 }) });
    expect(await disablePush("device")).toEqual({ ok: true, devices: 0 });
    expect(browser.storage.has(PUSH_RENEW_KEY)).toBe(false);

    const failing = pushBrowser({ subscription: { endpoint: APPLE, key: NEW_KEY }, marker: FCM, server: answer(500) });
    expect(await disablePush("device")).toEqual({ ok: false, reason: "failed" });
    expect(failing.storage.get(PUSH_RENEW_KEY)).toBe(FCM);
  });
});

describe("the renewal on load (healPushKey)", () => {
  const refuse = () => {
    throw new Error("NotAllowedError");
  };

  it("runs at once, and listens for no tap when it didn't need one", async () => {
    const browser = pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY } });
    const stop = healPushKey(NEW_KEY);
    await vi.waitFor(() => expect(browser.posts()).toHaveLength(1));
    await vi.waitFor(() => expect(browser.events).toEqual([PUSH_CHANGED_EVENT]));
    browser.tap();
    await new Promise((r) => setTimeout(r, 0));
    expect(browser.subscribe).toHaveBeenCalledTimes(1);
    expect(browser.requestPermission).not.toHaveBeenCalled();
    stop();
  });

  it("refused without a tap: the first tap anywhere completes it", async () => {
    const browser = pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY } });
    browser.state.refuseSubscribe = refuse;
    const stop = healPushKey(NEW_KEY);
    await vi.waitFor(() => expect(browser.subscribe).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(browser.fetch).not.toHaveBeenCalled();

    browser.state.refuseSubscribe = null;
    browser.tap();
    await vi.waitFor(() => expect(browser.posts()).toEqual([{ subscription: browser.state.subscription!.toJSON(), replaces: FCM, renew: true }]));
    expect(browser.requestPermission).not.toHaveBeenCalled();
    // Done: later taps do nothing.
    browser.tap();
    await new Promise((r) => setTimeout(r, 0));
    expect(browser.subscribe).toHaveBeenCalledTimes(2);
    stop();
  });

  it("a browser that keeps refusing is tried on 3 taps, then left alone", async () => {
    const browser = pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY } });
    browser.state.refuseSubscribe = refuse;
    const stop = healPushKey(NEW_KEY);
    for (let attempts = 1; attempts <= 4; attempts++) {
      await vi.waitFor(() => expect(browser.subscribe).toHaveBeenCalledTimes(attempts));
      await new Promise((r) => setTimeout(r, 0));
      browser.tap();
    }
    await new Promise((r) => setTimeout(r, 0));
    browser.tap();
    await new Promise((r) => setTimeout(r, 0));
    expect(browser.subscribe).toHaveBeenCalledTimes(4);
    stop();
  });

  it("stopped (the shell unmounted): a tap no longer retries", async () => {
    const browser = pushBrowser({ subscription: { endpoint: FCM, key: OLD_KEY } });
    browser.state.refuseSubscribe = refuse;
    const stop = healPushKey(NEW_KEY);
    await vi.waitFor(() => expect(browser.subscribe).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    stop();
    browser.tap();
    await new Promise((r) => setTimeout(r, 0));
    expect(browser.subscribe).toHaveBeenCalledTimes(1);
  });
});
