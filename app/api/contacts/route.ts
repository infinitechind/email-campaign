import { requireUser } from "@/lib/auth";
import { cols, oid } from "@/lib/db";
import { cleanTags, EMAIL_RE, escRe, upsertContacts } from "@/lib/contacts";
import { normEmail } from "@/lib/suppress";

const csvCell = (v: unknown) => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** GET ?q=&list=&tag=&page= (JSON, 100 per page) or &format=csv (export everything matching). */
export async function GET(req: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? "").trim().toLowerCase();
  const list = oid(sp.get("list") ?? "");
  const tag = (sp.get("tag") ?? "").trim().toLowerCase();
  const filter = { workspaceId: user.ws, ...(q && { email: { $regex: escRe(q) } }), ...(list && { lists: list }), ...(tag && { tags: tag }) };
  const { contacts, lists, suppressions } = await cols();

  if (sp.get("format") === "csv") {
    const rows = await contacts.find(filter).sort({ email: 1 }).toArray();
    const keys = [...new Set(rows.flatMap((r) => Object.keys(r.fields ?? {})))];
    const lines = [["email", ...keys, "tags"].map(csvCell).join(","), ...rows.map((r) => [r.email, ...keys.map((k) => r.fields?.[k] ?? ""), r.tags.join(";")].map(csvCell).join(","))];
    return new Response("﻿" + lines.join("\r\n") + "\r\n", { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="contacts.csv"' } });
  }

  const page = Math.max(0, Number(sp.get("page") ?? 0) || 0);
  const [rows, total, ls] = await Promise.all([
    contacts.find(filter).sort({ updatedAt: -1 }).skip(page * 100).limit(100).toArray(),
    contacts.countDocuments(filter),
    lists.find({ workspaceId: user.ws }).toArray(),
  ]);
  const sup = new Set((await suppressions.find({ workspaceId: user.ws, email: { $in: rows.map((r) => r.email) } }, { projection: { email: 1 } }).toArray()).map((s) => s.email));
  const listName = new Map(ls.map((l) => [l._id.toHexString(), l.name]));
  return Response.json({
    total,
    rows: rows.map((r) => ({
      id: r._id.toHexString(),
      email: r.email,
      fields: r.fields ?? {},
      tags: r.tags,
      lists: r.lists.map((l) => ({ id: l.toHexString(), name: listName.get(l.toHexString()) ?? "?" })),
      suppressed: sup.has(r.email),
      updatedAt: r.updatedAt,
    })),
  });
}

/** Add one or many contacts: { email, fields?, tags?, listId? } or { contacts: [...], listId?, tags? }. */
export async function POST(req: Request) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const b = (await req.json().catch(() => ({}))) as { email?: string; fields?: Record<string, string>; tags?: unknown; listId?: string; contacts?: { email: string; fields?: Record<string, string> }[] };
  const items = b.contacts ?? (b.email ? [{ email: b.email, fields: b.fields }] : []);
  const rows = items.filter((c) => EMAIL_RE.test(String(c?.email ?? "").trim())).map((c) => ({ ...(c.fields ?? {}), email: normEmail(c.email) }));
  if (!rows.length) return Response.json({ error: "No valid email addresses" }, { status: 400 });
  if (rows.length > 10_000) return Response.json({ error: "Up to 10,000 contacts per request — use CSV import for more" }, { status: 400 });
  const listId = oid(b.listId ?? "");
  if (listId && !(await (await cols()).lists.findOne({ _id: listId, workspaceId: user.ws }))) return Response.json({ error: "List not found" }, { status: 404 });
  const r = await upsertContacts(user.ws, rows, "email", { listId, tags: cleanTags(b.tags) });
  return Response.json(r, { status: 201 });
}
