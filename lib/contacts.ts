import Papa from "papaparse";
import { cols, type ObjectId } from "./db";
import { normEmail } from "./suppress";

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Parse a recipients CSV (needs an "email" column). Returns rows keyed by header, deduped, + invalid addresses. */
export function parseRecipientsCsv(text: string): { rows: Record<string, string>[]; emailKey: string; invalid: string[] } | { error: string } {
  const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim() });
  const emailKey = parsed.meta.fields?.find((f) => f.toLowerCase() === "email");
  if (!emailKey) return { error: 'CSV must have a header row with an "email" column' };
  const seen = new Set<string>();
  const rows: Record<string, string>[] = [];
  const invalid: string[] = [];
  for (const row of parsed.data) {
    const email = (row[emailKey] ?? "").trim();
    if (!EMAIL_RE.test(email)) {
      if (email) invalid.push(email);
      continue;
    }
    if (seen.has(email.toLowerCase())) continue;
    seen.add(email.toLowerCase());
    rows.push({ ...row, [emailKey]: email });
  }
  return { rows, emailKey, invalid };
}

/** Upsert contacts (merging fields; adding — never removing — tags and list memberships). */
export async function upsertContacts(workspaceId: ObjectId, rows: Record<string, string>[], emailKey: string, opts: { listId?: ObjectId | null; tags?: string[] }) {
  const { contacts } = await cols();
  const now = new Date();
  let upserted = 0;
  let updated = 0;
  for (let i = 0; i < rows.length; i += 1000) {
    const ops = rows.slice(i, i + 1000).map((row) => {
      const email = normEmail(row[emailKey]);
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(row)) if (k !== emailKey && k.trim() && v != null && String(v).trim() !== "") fields[`fields.${k.trim().replace(/[.$]/g, "_")}`] = String(v).trim();
      return {
        updateOne: {
          filter: { workspaceId, email },
          update: {
            $set: { ...fields, updatedAt: now },
            $setOnInsert: { workspaceId, email, createdAt: now, ...(Object.keys(fields).length ? {} : { fields: {} }) },
            $addToSet: { tags: { $each: opts.tags ?? [] }, lists: { $each: opts.listId ? [opts.listId] : [] } },
          },
          upsert: true,
        },
      };
    });
    const r = await contacts.bulkWrite(ops as never, { ordered: false });
    upserted += r.upsertedCount;
    updated += r.modifiedCount;
  }
  return { created: upserted, updated };
}

export const cleanTags = (v: unknown): string[] =>
  [...new Set((Array.isArray(v) ? v : String(v ?? "").split(",")).map((t) => String(t).trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 50);
