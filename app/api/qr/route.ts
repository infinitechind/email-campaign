import { requireUser } from "@/lib/auth";
import { cols, type ObjectId } from "@/lib/db";
import { NO_LOGO, qrOut } from "@/lib/qr";
import { insertQr, qrFieldsFrom } from "@/lib/qrInput";
import { shortBase } from "@/lib/shortBase";
import { audit } from "@/lib/workspace";

type Stats = { _id: ObjectId; total: number; unique: number; last: Date | null; week: number };

/** GET ?group= — the workspace's QR codes (personal campaign QR codes excluded). */
export async function GET(req: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const group = new URL(req.url).searchParams.get("group");
  const { qrcodes, qrScans } = await cols();
  const list = await qrcodes.find({ userId: user.ws, campaignId: { $in: [null] }, ...(group && { group }) }, NO_LOGO).sort({ _id: -1 }).toArray();
  const weekAgo = new Date(Date.now() - 7 * 864e5);
  const stats = await qrScans
    .aggregate<Stats>([
      { $match: { qrId: { $in: list.map((q) => q._id) }, bot: false } },
      { $group: { _id: { q: "$qrId", v: "$visitor" }, n: { $sum: 1 }, last: { $max: "$at" }, week: { $sum: { $cond: [{ $gte: ["$at", weekAgo] }, 1, 0] } } } },
      { $group: { _id: "$_id.q", total: { $sum: "$n" }, unique: { $sum: 1 }, last: { $max: "$last" }, week: { $sum: "$week" } } },
    ])
    .toArray();
  const byId = new Map(stats.map((s) => [s._id.toHexString(), s]));
  const base = await shortBase(req, user.ws);
  return Response.json(list.map((q) => qrOut(q, base, byId.get(q._id.toHexString()) ?? { total: 0, unique: 0, last: null, week: 0 })));
}

/** Create one QR code: { name, type?, targetUrl | content, utm?, group?, design?, logo? }. */
export async function POST(req: Request) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const v = qrFieldsFrom(body, null);
  if (!v.ok) return Response.json({ error: v.error }, { status: 400 });
  const qr = await insertQr(user.ws, v.set);
  if (!qr) return Response.json({ error: "Could not allocate a short code, please try again" }, { status: 500 });
  await audit(user.ws, user._id, "qr.created", qr.name);
  return Response.json(qrOut({ ...qr, logo: undefined }, await shortBase(req, user.ws)), { status: 201 });
}
