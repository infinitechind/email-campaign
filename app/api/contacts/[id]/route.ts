import { requireUser } from "@/lib/auth";
import { cols, oid } from "@/lib/db";
import { cleanTags } from "@/lib/contacts";

/** PATCH { fields?, tags?, lists?: string[] } — replaces the given properties. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/contacts/[id]">) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const b = (await req.json().catch(() => ({}))) as { fields?: Record<string, unknown>; tags?: unknown; lists?: string[] };
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (b.fields && typeof b.fields === "object") {
    const f: Record<string, string> = {};
    for (const [k, v] of Object.entries(b.fields)) if (k.trim() && v != null && String(v).trim()) f[k.trim().replace(/[.$]/g, "_").slice(0, 60)] = String(v).slice(0, 2000);
    set.fields = f;
  }
  if ("tags" in b) set.tags = cleanTags(b.tags);
  if (Array.isArray(b.lists)) {
    const ids = b.lists.map(oid).filter((x) => x !== null);
    const valid = await (await cols()).lists.find({ _id: { $in: ids }, workspaceId: user.ws }).toArray();
    set.lists = valid.map((l) => l._id);
  }
  const r = id ? await (await cols()).contacts.updateOne({ _id: id, workspaceId: user.ws }, { $set: set }) : null;
  if (!r?.matchedCount) return Response.json({ error: "Contact not found" }, { status: 404 });
  return Response.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/contacts/[id]">) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const r = id ? await (await cols()).contacts.deleteOne({ _id: id, workspaceId: user.ws }) : null;
  if (!r?.deletedCount) return Response.json({ error: "Contact not found" }, { status: 404 });
  return Response.json({ ok: true });
}
