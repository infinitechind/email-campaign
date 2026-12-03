import { requireUser } from "@/lib/auth";
import { cols } from "@/lib/db";

/** Recent activity in the active workspace (admins). */
export async function GET() {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const { audit, users } = await cols();
  const rows = await audit.find({ workspaceId: user.ws }).sort({ at: -1 }).limit(200).toArray();
  const us = await users.find({ _id: { $in: [...new Set(rows.map((r) => r.userId?.toHexString()).filter(Boolean))].map((h) => rows.find((r) => r.userId?.toHexString() === h)!.userId!) } }).toArray();
  const name = new Map(us.map((u) => [u._id.toHexString(), u.name || u.email]));
  return Response.json(rows.map((r) => ({ at: r.at, action: r.action, target: r.target, meta: r.meta ?? null, by: r.userId ? (name.get(r.userId.toHexString()) ?? "Someone") : "System" })));
}
