import { requireUser, setSessionWorkspace } from "@/lib/auth";
import { cols } from "@/lib/db";
import { planOf } from "@/lib/plans";
import { audit } from "@/lib/workspace";

/** Workspaces the signed-in user belongs to. */
export async function GET() {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const { members, workspaces } = await cols();
  const mine = await members.find({ userId: user._id }).toArray();
  const ws = await workspaces.find({ _id: { $in: mine.map((m) => m.workspaceId) } }).toArray();
  const byId = new Map(ws.map((w) => [w._id.toHexString(), w]));
  return Response.json(
    mine
      .map((m) => {
        const w = byId.get(m.workspaceId.toHexString());
        return w && { id: w._id.toHexString(), name: w.name, role: m.role, plan: planOf(w).name, personal: w._id.equals(user._id), current: w._id.equals(user.ws) };
      })
      .filter(Boolean),
  );
}

/** Create a new (team) workspace and switch to it. */
export async function POST(req: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  if (user.via !== "session") return Response.json({ error: "Not available with API keys" }, { status: 403 });
  const name = String(((await req.json().catch(() => ({}))) as { name?: string }).name ?? "").trim().slice(0, 80);
  if (!name) return Response.json({ error: "Name the workspace" }, { status: 400 });
  const { workspaces, members } = await cols();
  const now = new Date();
  const { insertedId } = await workspaces.insertOne({ name, ownerId: user._id, plan: "free", createdAt: now });
  await members.insertOne({ workspaceId: insertedId, userId: user._id, role: "owner", createdAt: now });
  await setSessionWorkspace(insertedId);
  await audit(insertedId, user._id, "workspace.created", name);
  return Response.json({ id: insertedId.toHexString() }, { status: 201 });
}
