import crypto from "node:crypto";
import { requireUser } from "@/lib/auth";
import { cols, oid } from "@/lib/db";
import { deliver } from "@/lib/webhooks";

/** Send a test event (single attempt) and report the endpoint's response. */
export async function POST(_req: Request, ctx: RouteContext<"/api/settings/webhooks/[id]/test">) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const h = id ? await (await cols()).webhooks.findOne({ _id: id, workspaceId: user.ws }) : null;
  if (!h) return Response.json({ error: "Webhook not found" }, { status: 404 });
  const body = JSON.stringify({ id: crypto.randomUUID(), type: "test", created: new Date().toISOString(), data: { message: "Test event from Bulk Mailer" } });
  return Response.json(await deliver(h._id, h.url, h.secret, "test", body, 1));
}
