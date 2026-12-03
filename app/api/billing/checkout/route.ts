import { appUrl, requireUser } from "@/lib/auth";
import { cols, type PlanId } from "@/lib/db";
import { billingEnabled } from "@/lib/plans";
import { priceFor, stripe } from "@/lib/stripe";

/** { plan: "pro" | "business" } → Stripe Checkout URL for the active workspace (owners only). */
export async function POST(req: Request) {
  const user = await requireUser("owner");
  if (user instanceof Response) return user;
  if (!billingEnabled()) return Response.json({ error: "Billing isn't enabled on this server (set STRIPE_SECRET_KEY)" }, { status: 400 });
  const plan = ((await req.json().catch(() => ({}))) as { plan?: PlanId }).plan;
  const price = plan && priceFor(plan);
  if (!price) return Response.json({ error: "Unknown plan, or its Stripe price isn't configured" }, { status: 400 });

  const { workspaces } = await cols();
  const ws = await workspaces.findOne({ _id: user.ws });
  if (ws?.billing?.subscriptionId && ws.billing.status && ["active", "trialing", "past_due"].includes(ws.billing.status))
    return Response.json({ error: "This workspace already has a subscription — change plans in the billing portal" }, { status: 409 });

  const base = appUrl(req);
  const session = await stripe<{ url: string }>("checkout/sessions", {
    mode: "subscription",
    "line_items[0][price]": price,
    "line_items[0][quantity]": 1,
    client_reference_id: user.ws.toHexString(),
    "metadata[workspaceId]": user.ws.toHexString(),
    "subscription_data[metadata][workspaceId]": user.ws.toHexString(),
    ...(ws?.billing?.customerId ? { customer: ws.billing.customerId } : { customer_email: user.email }),
    allow_promotion_codes: true,
    success_url: `${base}/dashboard#billing`,
    cancel_url: `${base}/dashboard#billing`,
  });
  return Response.json({ url: session.url });
}
