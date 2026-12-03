import crypto from "node:crypto";
import { appUrl, requireUser } from "@/lib/auth";
import { cols, type Role } from "@/lib/db";
import { workspacePlan } from "@/lib/plans";
import { fromHeader, makeTransport } from "@/lib/queue";
import { audit } from "@/lib/workspace";

const ROLES: Role[] = ["admin", "editor", "viewer"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Invite someone by email. Returns a link (valid 7 days); optionally emails it through the workspace SMTP. */
export async function POST(req: Request) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const b = (await req.json().catch(() => ({}))) as { email?: string; role?: Role; send?: boolean };
  const email = String(b.email ?? "").trim().toLowerCase();
  const role = ROLES.includes(b.role as Role) ? (b.role as Role) : "editor";
  if (!EMAIL_RE.test(email)) return Response.json({ error: "Enter a valid email address" }, { status: 400 });

  const { members, invites, users, workspaces, smtp } = await cols();
  const plan = await workspacePlan(user.ws);
  const seats = (await members.countDocuments({ workspaceId: user.ws })) + (await invites.countDocuments({ workspaceId: user.ws, expiresAt: { $gt: new Date() } }));
  if (seats >= plan.seats) return Response.json({ error: `The ${plan.name} plan includes ${plan.seats} seat${plan.seats === 1 ? "" : "s"} — upgrade to invite more people.`, upgrade: true }, { status: 402 });
  const existing = await users.findOne({ email: { $regex: `^${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } });
  if (existing && (await members.findOne({ workspaceId: user.ws, userId: existing._id }))) return Response.json({ error: "That person is already a member" }, { status: 409 });

  const token = crypto.randomBytes(24).toString("base64url");
  const now = new Date();
  await invites.deleteMany({ workspaceId: user.ws, email });
  await invites.insertOne({
    _id: crypto.createHash("sha256").update(token).digest("hex"),
    workspaceId: user.ws,
    email,
    role,
    invitedBy: user._id,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 7 * 864e5),
  });
  const link = `${appUrl(req)}/invite/${token}`;
  await audit(user.ws, user._id, "member.invited", email, { role });

  let emailed: string | null = null;
  if (b.send) {
    const cfg = await smtp.findOne({ _id: user.ws });
    const ws = await workspaces.findOne({ _id: user.ws });
    if (!cfg) emailed = "not sent — configure SMTP first";
    else {
      try {
        await makeTransport(cfg).sendMail({
          from: fromHeader(cfg),
          to: email,
          subject: `${user.name || user.email} invited you to ${ws?.name ?? "a workspace"} on Bulk Mailer`,
          text: `You've been invited to join "${ws?.name}" as ${role}.\n\nAccept the invitation (valid 7 days):\n${link}\n\nSign in with the Google account for ${email}.`,
        });
        emailed = "sent";
      } catch (e) {
        emailed = `not sent — ${(e as Error).message}`;
      }
    }
  }
  return Response.json({ link, emailed }, { status: 201 });
}

export async function DELETE(req: Request) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const r = await (await cols()).invites.deleteOne({ _id: id, workspaceId: user.ws });
  if (!r.deletedCount) return Response.json({ error: "Invite not found" }, { status: 404 });
  await audit(user.ws, user._id, "member.invite_revoked");
  return Response.json({ ok: true });
}
