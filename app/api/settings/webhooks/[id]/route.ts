import { requireUser } from "@/lib/auth";
import { cols, oid } from "@/lib/db";
import { audit } from "@/lib/workspace";
import { cleanEvents, cleanHookUrl } from "@/lib/webhooks";

export async function PATCH(req: Request, ctx: RouteContext<"/api/settings/webhooks/[id]">) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const b = (await req.json().catch(() => ({}))) as { url?: string; events?: string[]; active?: boolean };
  const set: Record<string, unknown> = {};
  if ("url" in b) {
    const url = cleanHookUrl(b.url);
    if (!url) return Response.json({ error: "Enter an https:// URL" }, { status: 400 });
    set.url = url;
  }
  if ("events" in b) set.events = cleanEvents(b.events);
  if ("active" in b) set.active = !!b.active;
  const r = id ? await (await cols()).webhooks.updateOne({ _id: id, workspaceId: user.ws }, { $set: set }) : null;
  if (!r?.matchedCount) return Response.json({ error: "Webhook not found" }, { status: 404 });
  return Response.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/settings/webhooks/[id]">) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const r = id ? await (await cols()).webhooks.deleteOne({ _id: id, workspaceId: user.ws }) : null;
  if (!r?.deletedCount) return Response.json({ error: "Webhook not found" }, { status: 404 });
  await audit(user.ws, user._id, "webhook.deleted", id!.toHexString());
  return Response.json({ ok: true });
}
