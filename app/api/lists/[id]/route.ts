import { requireUser } from "@/lib/auth";
import { cols, oid } from "@/lib/db";
import { audit } from "@/lib/workspace";

export async function PATCH(req: Request, ctx: RouteContext<"/api/lists/[id]">) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const name = String(((await req.json().catch(() => ({}))) as { name?: string }).name ?? "").trim().slice(0, 80);
  if (!id || !name) return Response.json({ error: "Name the list" }, { status: 400 });
  const r = await (await cols()).lists.updateOne({ _id: id, workspaceId: user.ws }, { $set: { name } }).catch((e) => {
    if ((e as { code?: number }).code === 11000) return null;
    throw e;
  });
  if (!r) return Response.json({ error: "A list with that name already exists" }, { status: 409 });
  if (!r.matchedCount) return Response.json({ error: "List not found" }, { status: 404 });
  return Response.json({ ok: true });
}

/** Delete a list. ?contacts=1 also deletes its contacts; otherwise they stay (just leave the list). */
export async function DELETE(req: Request, ctx: RouteContext<"/api/lists/[id]">) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const { lists, contacts } = await cols();
  const l = id ? await lists.findOne({ _id: id, workspaceId: user.ws }) : null;
  if (!l) return Response.json({ error: "List not found" }, { status: 404 });
  const withContacts = new URL(req.url).searchParams.get("contacts") === "1";
  if (withContacts) await contacts.deleteMany({ workspaceId: user.ws, lists: l._id });
  else await contacts.updateMany({ workspaceId: user.ws, lists: l._id }, { $pull: { lists: l._id } });
  await lists.deleteOne({ _id: l._id });
  await audit(user.ws, user._id, "list.deleted", l.name, { withContacts });
  return Response.json({ ok: true });
}
