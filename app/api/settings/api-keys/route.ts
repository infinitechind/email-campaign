import { hashApiKey, newApiKey, requireUser } from "@/lib/auth";
import { cols } from "@/lib/db";
import { requireFeature } from "@/lib/plans";
import { audit } from "@/lib/workspace";

export async function GET() {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const keys = await (await cols()).apiKeys.find({ workspaceId: user.ws }).sort({ createdAt: -1 }).toArray();
  return Response.json(keys.map((k) => ({ id: k._id.slice(0, 16), name: k.name, prefix: k.prefix, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt })));
}

/** { name } → the key, shown once. */
export async function POST(req: Request) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  if (user.via !== "session") return Response.json({ error: "API keys can't create API keys" }, { status: 403 });
  const denied = await requireFeature(user.ws, "api");
  if (denied) return denied;
  const name = String(((await req.json().catch(() => ({}))) as { name?: string }).name ?? "").trim().slice(0, 60) || "API key";
  const key = newApiKey();
  await (await cols()).apiKeys.insertOne({ _id: hashApiKey(key), workspaceId: user.ws, userId: user._id, name, prefix: `${key.slice(0, 12)}…`, createdAt: new Date(), lastUsedAt: null });
  await audit(user.ws, user._id, "api_key.created", name);
  return Response.json({ key, name }, { status: 201 });
}

/** ?id=<first 16 chars of the key's hash> */
export async function DELETE(req: Request) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const id = (new URL(req.url).searchParams.get("id") ?? "").replace(/[^0-9a-f]/g, "");
  if (id.length !== 16) return Response.json({ error: "Key not found" }, { status: 404 });
  const r = await (await cols()).apiKeys.deleteOne({ workspaceId: user.ws, _id: { $regex: `^${id}` } });
  if (!r.deletedCount) return Response.json({ error: "Key not found" }, { status: 404 });
  await audit(user.ws, user._id, "api_key.revoked", id);
  return Response.json({ ok: true });
}
