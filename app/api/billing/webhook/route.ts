import { cols, oid, type PlanId } from "@/lib/db";
import { planForPrice, stripe, verifyStripeSignature } from "@/lib/stripe";
import { audit } from "@/lib/workspace";

type Sub = { id: string; customer: string; status: string; current_period_end?: number; metadata?: { workspaceId?: string }; items?: { data?: { price?: { id?: string }; current_period_end?: number }[] } };

/** Stripe → plan changes. Configure the endpoint in Stripe with STRIPE_WEBHOOK_SECRET. */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const raw = await req.text();
  if (!secret || !verifyStripeSignature(raw, req.headers.get("stripe-signature"), secret)) return Response.json({ error: "Bad signature" }, { status: 400 });
  const event = JSON.parse(raw) as { type: string; data: { object: Record<string, unknown> } };
  const obj = event.data.object;

  if (event.type === "checkout.session.completed" && obj.mode === "subscription") {
    const wsId = oid(String(obj.client_reference_id ?? (obj.metadata as { workspaceId?: string })?.workspaceId ?? ""));
    if (wsId && typeof obj.subscription === "string") {
      const sub = await stripe<Sub>(`subscriptions/${obj.subscription}`, {}, "GET");
      await applySub(sub, wsId);
    }
  } else if (event.type.startsWith("customer.subscription.")) {
    const sub = obj as unknown as Sub;
    const wsId = oid(sub.metadata?.workspaceId ?? "");
    await applySub(sub, wsId, event.type === "customer.subscription.deleted");
  }
  return Response.json({ received: true });
}

async function applySub(sub: Sub, wsId: ReturnType<typeof oid>, deleted = false) {
  const { workspaces } = await cols();
  const ws = wsId ? await workspaces.findOne({ _id: wsId }) : await workspaces.findOne({ "billing.customerId": sub.customer });
  if (!ws) return;
  const active = !deleted && ["active", "trialing", "past_due"].includes(sub.status);
  const plan: PlanId = active ? (planForPrice(sub.items?.data?.[0]?.price?.id) ?? ws.plan) : "free";
  const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  await workspaces.updateOne(
    { _id: ws._id },
    { $set: { plan, billing: { customerId: sub.customer, subscriptionId: deleted ? null : sub.id, status: deleted ? "canceled" : sub.status, periodEnd: end ? new Date(end * 1000) : null } } },
  );
  if (plan !== ws.plan) await audit(ws._id, null, "billing.plan_changed", plan, { from: ws.plan, status: sub.status });
}
