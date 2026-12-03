import { requireUser, setSessionWorkspace } from "@/lib/auth";
import { cols, oid } from "@/lib/db";

export async function POST(req: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const id = oid(String(((await req.json().catch(() => ({}))) as { id?: string }).id ?? ""));
  const m = id ? await (await cols()).members.findOne({ workspaceId: id, userId: user._id }) : null;
  if (!m) return Response.json({ error: "Workspace not found" }, { status: 404 });
  await setSessionWorkspace(m.workspaceId);
  return Response.json({ ok: true });
}
