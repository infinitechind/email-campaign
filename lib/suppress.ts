import { cols, type ObjectId, type SuppressionReason } from "./db";

export const normEmail = (e: string) => e.trim().toLowerCase();

/** Add an address to the workspace's do-not-email list (first reason wins, except complaints override). */
export async function suppress(workspaceId: ObjectId, email: string, reason: SuppressionReason, source?: string) {
  const { suppressions } = await cols();
  const e = normEmail(email);
  if (reason === "complained") {
    await suppressions.updateOne({ workspaceId, email: e }, { $set: { reason, source: source ?? null, at: new Date() } }, { upsert: true });
  } else {
    await suppressions.updateOne({ workspaceId, email: e }, { $setOnInsert: { reason, source: source ?? null, at: new Date() } }, { upsert: true });
  }
}

/** Which of `emails` are suppressed in this workspace (lower-cased set). */
export async function suppressedAmong(workspaceId: ObjectId, emails: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const list = [...new Set(emails.map(normEmail))];
  for (let i = 0; i < list.length; i += 5000) {
    const rows = await (await cols()).suppressions.find({ workspaceId, email: { $in: list.slice(i, i + 5000) } }, { projection: { email: 1 } }).toArray();
    for (const r of rows) out.add(r.email);
  }
  return out;
}
