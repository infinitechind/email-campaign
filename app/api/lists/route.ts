import { requireUser } from "@/lib/auth";
import { cols } from "@/lib/db";
import { audit } from "@/lib/workspace";

export async function GET() {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const { lists, contacts, suppressions } = await cols();
  const ls = await lists.find({ workspaceId: user.ws }).sort({ name: 1 }).toArray();
  const counts = await contacts.aggregate<{ _id: unknown; n: number }>([{ $match: { workspaceId: user.ws } }, { $unwind: "$lists" }, { $group: { _id: "$lists", n: { $sum: 1 } } }]).toArray();
  const byId = new Map(counts.map((c) => [String(c._id), c.n]));
  return Response.json({
    lists: ls.map((l) => ({ id: l._id.toHexString(), name: l.name, count: byId.get(l._id.toHexString()) ?? 0, createdAt: l.createdAt })),
    total: await contacts.countDocuments({ workspaceId: user.ws }),
    suppressed: await suppressions.countDocuments({ workspaceId: user.ws }),
  });
}

export async function POST(req: Request) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const name = String(((await req.json().catch(() => ({}))) as { name?: string }).name ?? "").trim().slice(0, 80);
  if (!name) return Response.json({ error: "Name the list" }, { status: 400 });
  try {
    const { insertedId } = await (await cols()).lists.insertOne({ workspaceId: user.ws, name, createdAt: new Date() });
    await audit(user.ws, user._id, "list.created", name);
    return Response.json({ id: insertedId.toHexString(), name }, { status: 201 });
  } catch (e) {
    if ((e as { code?: number }).code === 11000) return Response.json({ error: "A list with that name already exists" }, { status: 409 });
    throw e;
  }
}
