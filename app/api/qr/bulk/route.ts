import Papa from "papaparse";
import { requireUser } from "@/lib/auth";
import { qrOut } from "@/lib/qr";
import { insertQr, qrFieldsFrom } from "@/lib/qrInput";
import { shortBase } from "@/lib/shortBase";
import { audit } from "@/lib/workspace";

/**
 * Bulk-create QR codes from a CSV with columns `name` and `url` (website type).
 * multipart: file, group (name for the batch), design (JSON, shared style). Max 1,000 rows.
 */
export async function POST(req: Request) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "CSV file is required" }, { status: 400 });
  const group = String(form.get("group") ?? "").trim().slice(0, 80) || `Batch ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
  let design: unknown = undefined;
  try {
    design = form.get("design") ? JSON.parse(String(form.get("design"))) : undefined;
  } catch {
    return Response.json({ error: "Invalid design" }, { status: 400 });
  }

  const parsed = Papa.parse<Record<string, string>>(await file.text(), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase() });
  const fields = parsed.meta.fields ?? [];
  const urlKey = fields.find((f) => ["url", "link", "destination", "target"].includes(f));
  const nameKey = fields.find((f) => ["name", "title", "label"].includes(f));
  if (!urlKey) return Response.json({ error: 'CSV needs a "url" column (and optionally "name")' }, { status: 400 });
  if (parsed.data.length > 1000) return Response.json({ error: "Up to 1,000 QR codes per batch" }, { status: 400 });

  const errors: { row: number; error: string }[] = [];
  const created = [];
  const base = await shortBase(req, user.ws);
  for (const [i, row] of parsed.data.entries()) {
    const v = qrFieldsFrom({ name: (nameKey && row[nameKey]) || `${group} #${i + 1}`, targetUrl: row[urlKey], group, design }, null);
    if (!v.ok) {
      errors.push({ row: i + 2, error: v.error });
      continue;
    }
    const qr = await insertQr(user.ws, v.set);
    if (qr) created.push(qrOut({ ...qr, logo: undefined }, base));
  }
  await audit(user.ws, user._id, "qr.bulk_created", group, { created: created.length, errors: errors.length });
  return Response.json({ group, created, errors }, { status: created.length ? 201 : 400 });
}
