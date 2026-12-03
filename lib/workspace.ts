import { cols, type ObjectId, type UserDoc } from "./db";

/** Every user has a personal workspace whose id equals their user id (so pre-workspace data needed no migration). */
export async function ensurePersonalWorkspace(u: Pick<UserDoc, "_id" | "name" | "email">) {
  const { workspaces, members } = await cols();
  const now = new Date();
  await workspaces.updateOne(
    { _id: u._id },
    { $setOnInsert: { name: `${(u.name || u.email.split("@")[0]).split(" ")[0]}'s workspace`, ownerId: u._id, plan: "free", createdAt: now } },
    { upsert: true },
  );
  await members.updateOne(
    { workspaceId: u._id, userId: u._id },
    { $setOnInsert: { workspaceId: u._id, userId: u._id, role: "owner", createdAt: now } },
    { upsert: true },
  );
}

/** Append to the workspace activity log. Never throws (logging must not break the action). */
export async function audit(workspaceId: ObjectId, userId: ObjectId | null, action: string, target?: string | null, meta?: Record<string, unknown>) {
  try {
    await (await cols()).audit.insertOne({ workspaceId, userId, action, target: target ?? null, ...(meta && { meta }), at: new Date() });
  } catch (err) {
    console.error("[audit] failed", err);
  }
}
