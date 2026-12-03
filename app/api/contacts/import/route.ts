import { requireUser } from "@/lib/auth";
import { cols, oid } from "@/lib/db";
import { cleanTags, parseRecipientsCsv, upsertContacts } from "@/lib/contacts";
import { audit } from "@/lib/workspace";

/** multipart: file (CSV with an email column), listId? or newList?, tags? (comma-separated). */
export async function POST(req: Request) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "CSV file is required" }, { status: 400 });
  const parsed = parseRecipientsCsv(await file.text());
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  if (!parsed.rows.length) return Response.json({ error: "No valid email addresses found" }, { status: 400 });

  const { lists } = await cols();
  let listId = oid(String(form.get("listId") ?? ""));
  if (listId && !(await lists.findOne({ _id: listId, workspaceId: user.ws }))) return Response.json({ error: "List not found" }, { status: 404 });
  const newList = String(form.get("newList") ?? "").trim().slice(0, 80);
  if (!listId && newList) {
    const existing = await lists.findOne({ workspaceId: user.ws, name: newList });
    listId = existing?._id ?? (await lists.insertOne({ workspaceId: user.ws, name: newList, createdAt: new Date() })).insertedId;
  }
  const r = await upsertContacts(user.ws, parsed.rows, parsed.emailKey, { listId, tags: cleanTags(form.get("tags")) });
  await audit(user.ws, user._id, "contacts.imported", file.name, { ...r, invalid: parsed.invalid.length });
  return Response.json({ ...r, invalid: parsed.invalid.slice(0, 50), invalidCount: parsed.invalid.length, listId: listId?.toHexString() ?? null });
}
