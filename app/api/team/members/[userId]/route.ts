import { requireUser } from "@/lib/auth";
import { cols, oid, type Role } from "@/lib/db";
import { audit } from "@/lib/workspace";

const ROLES: Role[] = ["owner", "admin", "editor", "viewer"];

/** Change a member's role. Only owners can grant/revoke ownership; a workspace always keeps one owner. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/team/members/[userId]">) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const target = oid((await ctx.params).userId);
  const role = ((await req.json().catch(() => ({}))) as { role?: Role }).role;
  if (!target || !role || !ROLES.includes(role)) return Response.json({ error: "Invalid role" }, { status: 400 });
  const { members } = await cols();
  const m = await members.findOne({ workspaceId: user.ws, userId: target });
  if (!m) return Response.json({ error: "Member not found" }, { status: 404 });
  if ((role === "owner" || m.role === "owner") && user.role !== "owner") return Response.json({ error: "Only an owner can change ownership" }, { status: 403 });
  if (m.role === "owner" && role !== "owner" && (await members.countDocuments({ workspaceId: user.ws, role: "owner" })) <= 1)
    return Response.json({ error: "A workspace needs at least one owner" }, { status: 400 });
  await members.updateOne({ _id: m._id }, { $set: { role } });
  await audit(user.ws, user._id, "member.role_changed", target.toHexString(), { from: m.role, to: role });
  return Response.json({ ok: true });
}

/** Remove a member (admins), or leave the workspace yourself (anyone). */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/team/members/[userId]">) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const target = oid((await ctx.params).userId);
  if (!target) return Response.json({ error: "Member not found" }, { status: 404 });
  const self = target.equals(user._id);
  if (!self && !["owner", "admin"].includes(user.role)) return Response.json({ error: "Only admins can remove members" }, { status: 403 });
  if (user.ws.equals(target)) return Response.json({ error: "You can't leave your personal workspace" }, { status: 400 });
  const { members } = await cols();
  const m = await members.findOne({ workspaceId: user.ws, userId: target });
  if (!m) return Response.json({ error: "Member not found" }, { status: 404 });
  if (m.role === "owner" && user.role !== "owner") return Response.json({ error: "Only an owner can remove an owner" }, { status: 403 });
  if (m.role === "owner" && (await members.countDocuments({ workspaceId: user.ws, role: "owner" })) <= 1)
    return Response.json({ error: "Transfer ownership before the last owner leaves" }, { status: 400 });
  await members.deleteOne({ _id: m._id });
  await audit(user.ws, user._id, self ? "member.left" : "member.removed", target.toHexString());
  return Response.json({ ok: true });
}
