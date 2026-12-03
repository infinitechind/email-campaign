import { requireUser } from "@/lib/auth";
import { cols } from "@/lib/db";

/** Members and pending invites of the active workspace. */
export async function GET() {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const { members, users, invites } = await cols();
  const ms = await members.find({ workspaceId: user.ws }).sort({ createdAt: 1 }).toArray();
  const us = await users.find({ _id: { $in: ms.map((m) => m.userId) } }).toArray();
  const byId = new Map(us.map((u) => [u._id.toHexString(), u]));
  const pending = await invites.find({ workspaceId: user.ws, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 }).toArray();
  return Response.json({
    members: ms.map((m) => {
      const u = byId.get(m.userId.toHexString());
      return { userId: m.userId.toHexString(), role: m.role, name: u?.name ?? "", email: u?.email ?? "", picture: u?.picture ?? null, you: m.userId.equals(user._id), since: m.createdAt };
    }),
    invites: pending.map((i) => ({ id: i._id, email: i.email, role: i.role, expiresAt: i.expiresAt, createdAt: i.createdAt })),
  });
}
