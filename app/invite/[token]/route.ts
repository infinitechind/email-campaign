import crypto from "node:crypto";
import { appUrl, currentUser, setSessionWorkspace } from "@/lib/auth";
import { cols } from "@/lib/db";
import { workspacePlan } from "@/lib/plans";
import { audit } from "@/lib/workspace";

/** Accept a team invite. Not signed in → sign in first and come back here. */
export async function GET(req: Request, ctx: RouteContext<"/invite/[token]">) {
  const { token } = await ctx.params;
  const base = appUrl(req);
  const user = await currentUser();
  if (!user) return Response.redirect(`${base}/login?next=${encodeURIComponent(`/invite/${token}`)}`, 302);

  const { invites, members, workspaces } = await cols();
  const inv = await invites.findOne({ _id: crypto.createHash("sha256").update(token).digest("hex"), expiresAt: { $gt: new Date() } });
  if (!inv) return page(404, "Invitation not found", "This invitation link has expired or was already used. Ask for a new one.");
  if (inv.email !== user.email.toLowerCase())
    return page(403, "Wrong account", `This invitation is for ${inv.email}, but you're signed in as ${user.email}. Sign out and sign in with the invited account.`);

  const ws = await workspaces.findOne({ _id: inv.workspaceId });
  if (!ws) return page(404, "Workspace not found", "The workspace for this invitation no longer exists.");
  const plan = await workspacePlan(ws._id);
  const already = await members.findOne({ workspaceId: ws._id, userId: user._id });
  if (!already && (await members.countDocuments({ workspaceId: ws._id })) >= plan.seats)
    return page(402, "No seats left", `${ws.name} has no free seats on its ${plan.name} plan. Ask an admin to upgrade.`);
  if (!already) await members.insertOne({ workspaceId: ws._id, userId: user._id, role: inv.role, createdAt: new Date() });
  await invites.deleteOne({ _id: inv._id });
  await setSessionWorkspace(ws._id);
  await audit(ws._id, user._id, "member.joined", user.email, { role: inv.role });
  return Response.redirect(`${base}/dashboard#team`, 302);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
function page(status: number, title: string, text: string) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#f6f7fb;color:#18181b}main{max-width:26rem;padding:2rem;text-align:center}h1{font-size:1.25rem}p{color:#71717a}a{color:#4f46e5}</style>
<main><h1>${esc(title)}</h1><p>${esc(text)}</p><p><a href="/dashboard">Go to dashboard</a></p></main>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}
