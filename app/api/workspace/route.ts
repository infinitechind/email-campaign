import { requireUser } from "@/lib/auth";
import { cols } from "@/lib/db";
import { billingEnabled, planOf, sentThisMonth } from "@/lib/plans";
import { audit } from "@/lib/workspace";

/** The active workspace: name, your role, plan and this month's usage. */
export async function GET() {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const { workspaces, members } = await cols();
  const w = await workspaces.findOne({ _id: user.ws });
  if (!w) return Response.json({ error: "Workspace not found" }, { status: 404 });
  const plan = planOf(w);
  return Response.json({
    id: w._id.toHexString(),
    name: w.name,
    role: user.role,
    personal: w._id.equals(w.ownerId) && w._id.equals(user._id),
    plan: { ...plan, emailsPerMonth: Number.isFinite(plan.emailsPerMonth) ? plan.emailsPerMonth : null, seats: Number.isFinite(plan.seats) ? plan.seats : null },
    billing: { enabled: billingEnabled(), status: w.billing?.status ?? null, periodEnd: w.billing?.periodEnd ?? null },
    usage: { sent: await sentThisMonth(w._id), members: await members.countDocuments({ workspaceId: w._id }) },
  });
}

export async function PATCH(req: Request) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const name = String(((await req.json().catch(() => ({}))) as { name?: string }).name ?? "").trim().slice(0, 80);
  if (!name) return Response.json({ error: "Name the workspace" }, { status: 400 });
  await (await cols()).workspaces.updateOne({ _id: user.ws }, { $set: { name } });
  await audit(user.ws, user._id, "workspace.renamed", name);
  return Response.json({ ok: true });
}
