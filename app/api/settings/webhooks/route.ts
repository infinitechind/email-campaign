import crypto from "node:crypto";
import { requireUser } from "@/lib/auth";
import { cols } from "@/lib/db";
import { requireFeature } from "@/lib/plans";
import { cleanEvents, cleanHookUrl, WEBHOOK_EVENTS } from "@/lib/webhooks";
import { audit } from "@/lib/workspace";

export async function GET() {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const hooks = await (await cols()).webhooks.find({ workspaceId: user.ws }).sort({ createdAt: -1 }).toArray();
  return Response.json({
    events: WEBHOOK_EVENTS,
    hooks: hooks.map((h) => ({ id: h._id.toHexString(), url: h.url, events: h.events, active: h.active, secret: h.secret, lastStatus: h.lastStatus ?? null, lastError: h.lastError ?? null, lastAt: h.lastAt ?? null })),
  });
}

export async function POST(req: Request) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const denied = await requireFeature(user.ws, "webhooks");
  if (denied) return denied;
  const b = (await req.json().catch(() => ({}))) as { url?: string; events?: string[] };
  const url = cleanHookUrl(b.url);
  if (!url) return Response.json({ error: "Enter an https:// URL" }, { status: 400 });
  const { webhooks } = await cols();
  if ((await webhooks.countDocuments({ workspaceId: user.ws })) >= 10) return Response.json({ error: "Up to 10 webhook endpoints" }, { status: 400 });
  const doc = { workspaceId: user.ws, url, secret: `whsec_${crypto.randomBytes(24).toString("base64url")}`, events: cleanEvents(b.events), active: true, createdAt: new Date() };
  const { insertedId } = await webhooks.insertOne(doc);
  await audit(user.ws, user._id, "webhook.created", url);
  return Response.json({ id: insertedId.toHexString(), secret: doc.secret }, { status: 201 });
}
