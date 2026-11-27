"use client";

import { SESSION_EXPIRED_ERROR } from "@/lib/auth/session-expired";
import { iosBrowser } from "@/components/pwa/install";
import { isStandalone } from "@/components/pwa/install-store";

/**
 * The browser half of Web Push reminders (W-017): what this device can do,
 * and turning it on or off. Permission is only ever asked from a tap (the
 * post-workout ask, the Settings switch) — iOS requires the gesture, and
 * decision 8 forbids asking on load. A subscription the server can no longer
 * push to, because its VAPID key pair changed, is renewed without asking
 * anything (renewPushSubscription): the permission is already granted.
 */

/** Dispatched on window when a renewal changed this browser's subscription: a page holding its endpoint looks it up again. */
export const PUSH_CHANGED_EVENT = "fg:push-changed";
/**
 * localStorage: the endpoint a renewal is replacing, from before the old
 * subscription is dropped until the server has the new one. The only state
 * that survives between loads, so a renewal cut short goes on from where it stopped.
 */
export const PUSH_RENEW_KEY = "fg-push-renew";

export type PushSupport = "unsupported" | "ios-needs-install" | "denied" | "default" | "granted";

export type EnableResult =
  | { ok: true; devices: number }
  | { ok: false; reason: "denied" | "dismissed" | "unsupported" | "failed" | "offline" | "session" | "locked"; message?: string };

function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1);
}

export function pushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported";
  // iPhone/iPad: Web Push exists only inside the app added to the home screen (iOS 16.4+).
  if (isIos() && !isStandalone()) {
    return iosBrowser(navigator.userAgent, navigator.maxTouchPoints ?? 0) ? "ios-needs-install" : "unsupported";
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return Notification.permission === "granted" ? "granted" : "default";
}

/** For useSyncExternalStore: the permission can change in another tab or in the site settings. */
export function subscribePushSupport(onChange: () => void) {
  window.addEventListener("focus", onChange);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    document.removeEventListener("visibilitychange", onChange);
  };
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    return (await registration?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

/**
 * The key the server knows a device by (lib/push/device-key: SHA-256 of the
 * endpoint, base64url), or null when it can't be computed here.
 */
export async function deviceKeyOf(endpoint: string): Promise<string | null> {
  try {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)));
    let binary = "";
    for (const byte of digest) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  } catch {
    return null;
  }
}

/**
 * Whether this browser is one of the account's subscribed devices: its own
 * subscription, not merely any — one left by another account on this
 * browser, or turned off from another device, doesn't count.
 */
export async function isThisDeviceSubscribed(deviceKeys: readonly string[]): Promise<boolean> {
  const subscription = await currentSubscription();
  if (!subscription) return false;
  const key = await deviceKeyOf(subscription.endpoint);
  return key != null && deviceKeys.includes(key);
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = `${base64url}${"=".repeat((4 - (base64url.length % 4)) % 4)}`.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

const offline = () => navigator.onLine === false;

function renewMarker(): string | null {
  try {
    return localStorage.getItem(PUSH_RENEW_KEY);
  } catch {
    return null;
  }
}

function setRenewMarker(endpoint: string | null) {
  try {
    if (endpoint === null) localStorage.removeItem(PUSH_RENEW_KEY);
    else localStorage.setItem(PUSH_RENEW_KEY, endpoint);
  } catch {
    // No storage: the renewal still runs, it just can't be resumed on a later load.
  }
}

/**
 * Asks for permission FIRST (inside the tap), then subscribes this browser
 * with the server's key and saves it. The worker is registered on demand:
 * outside production it isn't registered on load.
 */
export async function enablePush(vapidPublicKey: string): Promise<EnableResult> {
  const support = pushSupport();
  if (support === "unsupported" || support === "ios-needs-install") return { ok: false, reason: "unsupported" };
  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch {
    return { ok: false, reason: "failed" };
  }
  if (permission === "denied") return { ok: false, reason: "denied" };
  if (permission !== "granted") return { ok: false, reason: "dismissed" };

  let subscription: PushSubscription;
  try {
    const registration =
      (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
    await navigator.serviceWorker.ready;
    const key = keyBytes(vapidPublicKey);
    let existing = await registration.pushManager.getSubscription();
    // Subscribed with another key (keys rotated): start over.
    if (existing && !sameKey(existing.options.applicationServerKey, key)) {
      await existing.unsubscribe().catch(() => undefined);
      existing = null;
    }
    subscription = existing ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  } catch {
    return { ok: false, reason: offline() ? "offline" : "failed" };
  }

  try {
    const replaces = renewMarker();
    const res = await fetch("/api/push/subscriptions", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      // A renewal left unfinished: this subscription takes the place of the row it was replacing.
      body: JSON.stringify({ subscription: subscription.toJSON(), ...(replaces ? { replaces } : {}) }),
    });
    const body = (await res.json().catch(() => ({}))) as { devices?: number; error?: string };
    if (res.ok) {
      setRenewMarker(null);
      return { ok: true, devices: body.devices ?? 1 };
    }
    if (res.status === 401) return { ok: false, reason: "session", message: SESSION_EXPIRED_ERROR };
    if (res.status === 409) return { ok: false, reason: "locked", message: body.error };
    return { ok: false, reason: "failed" };
  } catch {
    return { ok: false, reason: offline() ? "offline" : "failed" };
  }
}

/** Off for this browser, or for every device of the account. */
export async function disablePush(scope: "device" | "all"): Promise<{ ok: true; devices: number } | { ok: false; reason: "offline" | "failed" | "session" }> {
  const subscription = await currentSubscription();
  try {
    let devices = 0;
    if (scope === "all" || subscription) {
      const res = await fetch("/api/push/subscriptions", {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(scope === "all" ? { all: true } : { endpoint: subscription!.endpoint }),
      });
      if (res.status === 401) return { ok: false, reason: "session" };
      if (!res.ok) return { ok: false, reason: "failed" };
      devices = ((await res.json().catch(() => ({}))) as { devices?: number }).devices ?? 0;
    }
    await subscription?.unsubscribe().catch(() => undefined);
    setRenewMarker(null);
    return { ok: true, devices };
  } catch {
    return { ok: false, reason: offline() ? "offline" : "failed" };
  }
}

/**
 * What a renewal did: nothing to do ("current"), done ("renewed"), the
 * browser wants a tap before it subscribes ("retry-on-tap"), the server has no
 * record of this account opting in on this device ("not-mine"), push isn't on
 * here ("skipped"), or a step failed and the next run goes on from it ("failed").
 */
export type RenewResult = "current" | "renewed" | "retry-on-tap" | "not-mine" | "skipped" | "failed";

/**
 * Made with a key other than the server's. One whose key can't be read counts
 * as current: renewing on a guess would re-subscribe the device on every load.
 */
function madeWithAnotherKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const used = subscription.options?.applicationServerKey;
  return used != null && !sameKey(used, key);
}

/** Whether this browser's subscription has to be renewed for the server's key, or a renewal was left unfinished. */
export async function pushNeedsRenewal(vapidPublicKey: string): Promise<boolean> {
  if (renewMarker() !== null) return true;
  const subscription = await currentSubscription();
  try {
    return subscription != null && madeWithAnotherKey(subscription, keyBytes(vapidPublicKey));
  } catch {
    return false;
  }
}

async function renew(vapidPublicKey: string): Promise<RenewResult> {
  // Never asks: a device that isn't subscribed with the permission granted has nothing to renew.
  if (pushSupport() !== "granted") return "skipped";
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return "skipped";
  const key = keyBytes(vapidPublicKey);
  let subscription = await registration.pushManager.getSubscription();
  let replaces = renewMarker();
  if (subscription && madeWithAnotherKey(subscription, key)) {
    // The browser refuses a second subscription with another key, so the old one (useless since the
    // key changed) goes first. Its endpoint is written down before that: every later step can be redone.
    replaces = subscription.endpoint;
    setRenewMarker(replaces);
    if (!(await subscription.unsubscribe())) return "failed";
    subscription = null;
  }
  if (replaces === null) return "current";

  if (!subscription) {
    try {
      subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch {
      // Online and refused: an installed iOS app may want a tap for it.
      return offline() ? "failed" : "retry-on-tap";
    }
  }

  let res: Response;
  try {
    res = await fetch("/api/push/subscriptions", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subscription: subscription.toJSON(), replaces, renew: true }),
    });
  } catch {
    return "failed";
  }
  if (res.ok) {
    setRenewMarker(null);
    window.dispatchEvent(new Event(PUSH_CHANGED_EVENT));
    return "renewed";
  }
  if (res.status === 409) {
    // Turned off from another device, or another account's browser: a subscription nobody pushes to is dropped.
    setRenewMarker(null);
    await subscription.unsubscribe().catch(() => undefined);
    window.dispatchEvent(new Event(PUSH_CHANGED_EVENT));
    return "not-mine";
  }
  // Signed out, or the server is failing: the marker stays and the next run sends this again.
  return "failed";
}

let renewing: Promise<RenewResult> | null = null;

/**
 * Moves this browser's subscription to the server's current key, when it was
 * made with another one (the key pair was rotated): drops the old
 * subscription, subscribes again and saves the new one in the old one's
 * place. Without it the server keeps a row no push service accepts and the
 * app goes on saying notifications are on. Never asks for permission, and
 * costs two local calls when there is nothing to do. One run at a time.
 */
export function renewPushSubscription(vapidPublicKey: string): Promise<RenewResult> {
  renewing ??= renew(vapidPublicKey)
    .catch((): RenewResult => "failed")
    .finally(() => {
      renewing = null;
    });
  return renewing;
}

/** Taps a renewal waits for before leaving a browser that keeps refusing alone until the next load. */
const HEAL_TAP_RETRIES = 3;

/**
 * The renewal as the app runs it on load: once now and, where the browser
 * wants a tap before it subscribes, again inside the next tap anywhere.
 * Returns the cleanup.
 */
export function healPushKey(vapidPublicKey: string): () => void {
  let live = true;
  let taps = 0;
  const run = () => {
    void renewPushSubscription(vapidPublicKey).then((result) => {
      if (!live || result !== "retry-on-tap" || taps >= HEAL_TAP_RETRIES) return;
      taps += 1;
      // Capture: before the tapped control's own handler, while the gesture is fresh.
      window.addEventListener("click", run, { capture: true, once: true });
    });
  };
  run();
  return () => {
    live = false;
    window.removeEventListener("click", run, { capture: true });
  };
}

/** pt-BR for a failed enable (the switch and the ask). */
export function enableErrorText(result: Extract<EnableResult, { ok: false }>): string {
  switch (result.reason) {
    case "denied":
      return "Notificações bloqueadas neste navegador. Dá para liberar nas configurações do site.";
    case "dismissed":
      return "Sem a permissão do navegador não dá para lembrar você. Tente de novo quando quiser.";
    case "unsupported":
      return "Este navegador não recebe notificações.";
    case "offline":
      return "Sem conexão. Tente de novo quando o sinal voltar.";
    case "session":
      return SESSION_EXPIRED_ERROR;
    case "locked":
      return result.message ?? "Disponível depois do seu primeiro treino.";
    default:
      return "Não foi possível ativar agora. Tente de novo.";
  }
}
