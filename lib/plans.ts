import { cols, type ObjectId, type PlanId, type WorkspaceDoc } from "./db";

/**
 * Plans. Billing is switched on by setting STRIPE_SECRET_KEY; without it this is a self-hosted
 * install and every workspace gets the "unlimited" plan (no limits, no upgrade prompts).
 */
export type Plan = {
  id: PlanId;
  name: string;
  priceMonthly: number; // USD, display only — Stripe prices are the source of truth
  emailsPerMonth: number; // Infinity = no limit
  seats: number;
  features: { api: boolean; abTesting: boolean; customDomain: boolean; webhooks: boolean };
};

export const PLANS: Record<PlanId, Plan> = {
  free: { id: "free", name: "Free", priceMonthly: 0, emailsPerMonth: 500, seats: 1, features: { api: false, abTesting: false, customDomain: false, webhooks: false } },
  pro: { id: "pro", name: "Pro", priceMonthly: 19, emailsPerMonth: 25_000, seats: 3, features: { api: true, abTesting: true, customDomain: false, webhooks: true } },
  business: { id: "business", name: "Business", priceMonthly: 49, emailsPerMonth: 100_000, seats: 25, features: { api: true, abTesting: true, customDomain: true, webhooks: true } },
  unlimited: { id: "unlimited", name: "Self-hosted", priceMonthly: 0, emailsPerMonth: Infinity, seats: Infinity, features: { api: true, abTesting: true, customDomain: true, webhooks: true } },
};

export const billingEnabled = () => !!process.env.STRIPE_SECRET_KEY;

export function planOf(ws: Pick<WorkspaceDoc, "plan"> | null | undefined): Plan {
  if (!billingEnabled()) return PLANS.unlimited;
  return PLANS[ws?.plan ?? "free"] ?? PLANS.free;
}

export async function workspacePlan(workspaceId: ObjectId): Promise<Plan> {
  if (!billingEnabled()) return PLANS.unlimited;
  return planOf(await (await cols()).workspaces.findOne({ _id: workspaceId }, { projection: { plan: 1 } }));
}

export const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);

export async function sentThisMonth(workspaceId: ObjectId): Promise<number> {
  return (await (await cols()).usage.findOne({ _id: `${workspaceId.toHexString()}:${monthKey()}` }))?.sent ?? 0;
}

export async function countSent(workspaceId: ObjectId, n = 1) {
  const month = monthKey();
  await (await cols()).usage.updateOne(
    { _id: `${workspaceId.toHexString()}:${month}` },
    { $inc: { sent: n }, $setOnInsert: { workspaceId, month } },
    { upsert: true },
  );
}

/** Workspaces that have used up this month's emails (the queue skips them until next month or an upgrade). */
export async function overLimitWorkspaces(): Promise<ObjectId[]> {
  if (!billingEnabled()) return [];
  const { usage, workspaces } = await cols();
  const rows = await usage.find({ month: monthKey() }).toArray();
  if (!rows.length) return [];
  const ws = await workspaces.find({ _id: { $in: rows.map((r) => r.workspaceId) } }, { projection: { plan: 1 } }).toArray();
  const plan = new Map(ws.map((w) => [w._id.toHexString(), planOf(w)]));
  return rows.filter((r) => r.sent >= (plan.get(r.workspaceId.toHexString()) ?? planOf(null)).emailsPerMonth).map((r) => r.workspaceId);
}

/** 402 response when a plan doesn't include a feature. */
export async function requireFeature(workspaceId: ObjectId, feature: keyof Plan["features"]): Promise<Response | null> {
  const plan = await workspacePlan(workspaceId);
  if (plan.features[feature]) return null;
  const label = { api: "API access", abTesting: "A/B testing", customDomain: "Custom domains", webhooks: "Webhooks" }[feature];
  return Response.json({ error: `${label} isn't included in the ${plan.name} plan — upgrade under Settings → Billing.`, upgrade: true }, { status: 402 });
}
