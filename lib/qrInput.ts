import { Binary } from "mongodb";
import { cols, type ObjectId, type QrFields, type QrType } from "./db";
import { cleanTargetUrl, newCode, parseLogo } from "./qr";
import { cleanDesign, withDefaults } from "./qrDesign";
import { QR_TYPES, cleanContent, cleanUtm } from "./qrTypes";

/**
 * Validate a create (full) or update (partial) QR body into document fields.
 * Accepts: name, type, targetUrl, content, utm, group, design, logo, active.
 */
export function qrFieldsFrom(body: Record<string, unknown>, existing: Pick<QrFields, "type" | "targetUrl"> | null): { ok: true; set: Partial<QrFields> } | { ok: false; error: string } {
  const set: Partial<QrFields> = {};
  const creating = !existing;
  if ("name" in body || creating) {
    const name = String(body.name ?? "").trim().slice(0, 120);
    if (!name) return { ok: false, error: "Give the QR code a name" };
    set.name = name;
  }
  const type = ("type" in body ? body.type : (existing?.type ?? "url")) as QrType;
  if (!QR_TYPES.some((t) => t.id === type)) return { ok: false, error: "Unknown QR type" };
  if ("type" in body || creating) set.type = type;

  if (type === "url") {
    if ("targetUrl" in body || creating || ("type" in body && existing?.type !== "url")) {
      const url = cleanTargetUrl(body.targetUrl ?? (creating ? undefined : existing?.targetUrl));
      if (!url) return { ok: false, error: "Enter a valid http(s) destination URL" };
      set.targetUrl = url;
    }
    if ("type" in body) set.content = null;
  } else if ("content" in body || creating || "type" in body) {
    const c = cleanContent(type, body.content);
    if (!c.ok) return c;
    set.content = c.content;
    set.targetUrl = c.targetUrl ?? existing?.targetUrl ?? "about:blank";
  }
  if ("utm" in body) set.utm = cleanUtm(body.utm);
  if ("group" in body) set.group = String(body.group ?? "").trim().slice(0, 80) || null;
  if ("active" in body) set.active = !!body.active;

  const design = cleanDesign({ ...(body.fg !== undefined && { fg: body.fg }), ...(body.bg !== undefined && { bg: body.bg }), ...(body.design as object) });
  if (!design.ok) return design;
  if (creating) {
    const d = withDefaults(design.value);
    Object.assign(set, { design: d, fg: d.fg, bg: d.bg });
  } else if (Object.keys(design.value).length) {
    for (const [k, v] of Object.entries(design.value)) (set as Record<string, unknown>)[`design.${k}`] = v;
    if (design.value.fg) set.fg = design.value.fg;
    if (design.value.bg) set.bg = design.value.bg;
  }
  if ("logo" in body) {
    const logo = parseLogo(body.logo);
    if (!logo.ok) return logo;
    set.logo = logo.value ? new Binary(logo.value) : null;
    set.logoVersion = logo.value ? Date.now() : null;
  }
  return { ok: true, set };
}

/** Insert with a fresh unique short code (retries on the rare collision). */
export async function insertQr(ws: ObjectId, fields: Partial<QrFields>) {
  const { qrcodes } = await cols();
  const now = new Date();
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const doc = { userId: ws, active: true, createdAt: now, updatedAt: now, logo: null, logoVersion: null, utm: null, group: null, ...fields, code: newCode() } as QrFields;
      const { insertedId } = await qrcodes.insertOne(doc);
      return { _id: insertedId, ...doc };
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  }
  return null;
}
