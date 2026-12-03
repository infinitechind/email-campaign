import crypto from "node:crypto";
import type { PlanId } from "./db";

/** Minimal Stripe REST client (form-encoded), so no SDK dependency is needed. */
export async function stripe<T = Record<string, unknown>>(path: string, params: Record<string, string | number | boolean | undefined> = {}, method = "POST"): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("Stripe is not configured");
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) body.append(k, String(v));
  const res = await fetch(`https://api.stripe.com/v1/${path}${method === "GET" && body.size ? `?${body}` : ""}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...(method !== "GET" && { "Content-Type": "application/x-www-form-urlencoded" }) },
    body: method === "GET" ? undefined : body,
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(json.error?.message ?? `Stripe error ${res.status}`);
  return json;
}

export const priceFor = (plan: PlanId) => (plan === "pro" ? process.env.STRIPE_PRICE_PRO : plan === "business" ? process.env.STRIPE_PRICE_BUSINESS : undefined);
export const planForPrice = (priceId: string | undefined): PlanId | null =>
  priceId && priceId === process.env.STRIPE_PRICE_PRO ? "pro" : priceId && priceId === process.env.STRIPE_PRICE_BUSINESS ? "business" : null;

/** Verify a Stripe-Signature header (t=…,v1=…) against the raw body; 5-minute tolerance. */
export function verifyStripeSignature(raw: string, header: string | null, secret: string): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  return header
    .split(",")
    .filter((p) => p.startsWith("v1="))
    .some((p) => {
      const sig = Buffer.from(p.slice(3), "hex");
      const exp = Buffer.from(expected, "hex");
      return sig.length === exp.length && crypto.timingSafeEqual(sig, exp);
    });
}
