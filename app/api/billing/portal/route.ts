import { appUrl, requireUser } from "@/lib/auth";
import { cols } from "@/lib/db";
import { stripe } from "@/lib/stripe";

/** Stripe customer portal (change plan, card, invoices, cancel). */
export async function POST(req: Request) {
  const user = await requireUser("owner");
  if (user instanceof Response) return user;
  const ws = await (await cols()).workspaces.findOne({ _id: user.ws });
  if (!ws?.billing?.customerId) return Response.json({ error: "No subscription yet" }, { status: 400 });
  const s = await stripe<{ url: string }>("billing_portal/sessions", { customer: ws.billing.customerId, return_url: `${appUrl(req)}/dashboard#billing` });
  return Response.json({ url: s.url });
}
