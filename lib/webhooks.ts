import crypto from "node:crypto";
import { cols, type ObjectId } from "./db";
import { workspacePlan } from "./plans";

export const WEBHOOK_EVENTS = [
  "email.sent",
  "email.failed",
  "email.bounced",
  "email.opened",
  "email.clicked",
  "email.unsubscribed",
  "email.complained",
  "campaign.completed",
  "qr.scanned",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** Signature header: `t=<unix>,v1=<hex hmac_sha256(secret, "<t>.<body>")>` (same scheme as Stripe). */
export function signPayload(secret: string, body: string, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
}

/** Fire-and-forget: deliver an event to the workspace's subscribed endpoints, retrying 3× with backoff. */
export function emit(workspaceId: ObjectId, type: WebhookEvent, data: Record<string, unknown>) {
  void (async () => {
    const { webhooks } = await cols();
    const hooks = await webhooks.find({ workspaceId, active: true, events: { $in: [type, "*"] } }).toArray();
    if (!hooks.length || !(await workspacePlan(workspaceId)).features.webhooks) return;
    const body = JSON.stringify({ id: crypto.randomUUID(), type, created: new Date().toISOString(), data });
    await Promise.all(hooks.map((h) => deliver(h._id, h.url, h.secret, type, body)));
  })().catch((err) => console.error("[webhooks] emit failed", err));
}

export async function deliver(hookId: ObjectId, url: string, secret: string, type: string, body: string, attempts = 3): Promise<{ status: number | null; error: string | null }> {
  let last: { status: number | null; error: string | null } = { status: null, error: null };
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000 * 5 ** (i - 1))); // 1s, 5s
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "BulkMailer-Webhooks/1.0", "X-BulkMailer-Event": type, "X-BulkMailer-Signature": signPayload(secret, body) },
        body,
        signal: AbortSignal.timeout(10_000),
        redirect: "manual",
      });
      last = { status: res.status, error: res.ok ? null : `HTTP ${res.status}` };
      if (res.ok) break;
    } catch (e) {
      last = { status: null, error: (e as Error).message };
    }
  }
  await (await cols()).webhooks.updateOne({ _id: hookId }, { $set: { lastStatus: last.status, lastError: last.error, lastAt: new Date() } }).catch(() => {});
  return last;
}

export const cleanEvents = (v: unknown) => {
  const list = (Array.isArray(v) ? v : []).map(String).filter((e) => e === "*" || (WEBHOOK_EVENTS as readonly string[]).includes(e));
  return list.length ? [...new Set(list)] : ["*"];
};
export const cleanHookUrl = (v: unknown) => {
  try {
    const u = new URL(String(v ?? "").trim());
    // Private / local addresses are refused (no requests into the server's own network) unless
    // ALLOW_PRIVATE_WEBHOOKS=1 (self-hosted setups posting to an internal service, and tests).
    const local = /^(localhost|127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.|0\.|\[::1\]|\[f[cd])/.test(u.hostname);
    const allowPrivate = process.env.ALLOW_PRIVATE_WEBHOOKS === "1";
    if (local && !allowPrivate) return null;
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local && allowPrivate)) return null;
    return u.toString();
  } catch {
    return null;
  }
};

