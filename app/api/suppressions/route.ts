import { requireUser } from "@/lib/auth";
import { cols, type SuppressionReason } from "@/lib/db";
import { normEmail, suppress } from "@/lib/suppress";
import { audit } from "@/lib/workspace";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const csvCell = (v: unknown) => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** GET ?q=&reason=&page= (JSON) or ?format=csv (download). */
export async function GET(req: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? "").trim().toLowerCase();
  const reason = sp.get("reason") as SuppressionReason | null;
  const filter = {
    workspaceId: user.ws,
    ...(q && { email: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") } }),
    ...(reason && ["unsubscribed", "bounced", "complained", "manual"].includes(reason) && { reason }),
  };
  const { suppressions } = await cols();
  if (sp.get("format") === "csv") {
    const rows = await suppressions.find(filter).sort({ at: -1 }).toArray();
    const csv = ["email,reason,source,date_utc", ...rows.map((r) => [r.email, r.reason, r.source ?? "", r.at.toISOString()].map(csvCell).join(","))].join("\r\n");
    return new Response("﻿" + csv + "\r\n", { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="do-not-email-list.csv"' } });
  }
  const page = Math.max(0, Number(sp.get("page") ?? 0) || 0);
  const [rows, total, counts] = await Promise.all([
    suppressions.find(filter).sort({ at: -1 }).skip(page * 100).limit(100).toArray(),
    suppressions.countDocuments(filter),
    suppressions.aggregate<{ _id: string; n: number }>([{ $match: { workspaceId: user.ws } }, { $group: { _id: "$reason", n: { $sum: 1 } } }]).toArray(),
  ]);
  return Response.json({
    total,
    counts: Object.fromEntries(counts.map((c) => [c._id, c.n])),
    rows: rows.map((r) => ({ email: r.email, reason: r.reason, source: r.source ?? null, at: r.at })),
  });
}

/** Add addresses manually: { emails: string[] } or { text: "a@b.com, c@d.com\n…" }. */
export async function POST(req: Request) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const b = (await req.json().catch(() => ({}))) as { emails?: string[]; text?: string };
  const list = [...(b.emails ?? []), ...String(b.text ?? "").split(/[\s,;]+/)].map(normEmail).filter((e) => EMAIL_RE.test(e));
  const unique = [...new Set(list)].slice(0, 50_000);
  if (!unique.length) return Response.json({ error: "No valid email addresses" }, { status: 400 });
  for (const e of unique) await suppress(user.ws, e, "manual", user.email);
  await audit(user.ws, user._id, "suppression.added", null, { count: unique.length });
  return Response.json({ added: unique.length });
}

/** Remove one address: ?email=… (only manual entries and unsubscribes on request — removal is logged). */
export async function DELETE(req: Request) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const email = normEmail(new URL(req.url).searchParams.get("email") ?? "");
  const r = await (await cols()).suppressions.deleteOne({ workspaceId: user.ws, email });
  if (!r.deletedCount) return Response.json({ error: "Not on the list" }, { status: 404 });
  await audit(user.ws, user._id, "suppression.removed", email);
  return Response.json({ ok: true });
}
