"use client";

import { useEffect } from "react";
import { healPushKey } from "./push-client";

/**
 * Keeps this device's Web Push subscription on the server's current VAPID
 * key. In the signed-in shell, so it runs on every cold open and again when
 * the shell is re-rendered with another key (ResumeRefresh, after a long
 * sleep): after the key pair is rotated, each subscribed device repairs
 * itself the next time the app is opened, with nothing asked of the user.
 */
export function PushKeyHeal({ vapidPublicKey }: { vapidPublicKey: string }) {
  useEffect(() => healPushKey(vapidPublicKey), [vapidPublicKey]);
  return null;
}
