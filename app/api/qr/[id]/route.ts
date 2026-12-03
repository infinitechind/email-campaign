import { requireUser } from "@/lib/auth";
import { cols, oid } from "@/lib/db";
import { analyticsFor, isRange, NO_LOGO, qrOut, validTimeZone } from "@/lib/qr";
import { qrFieldsFrom } from "@/lib/qrInput";
import { shortBase } from "@/lib/shortBase";

/** GET /api/qr/:id?range=30d&tz=Europe/London → the QR code plus analytics for the range. */
export async function GET(req: Request, ctx: RouteContext<"/api/qr/[id]">) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const qr = id ? await (await cols()).qrcodes.findOne({ _id: id, userId: user.ws }, NO_LOGO) : null;
  if (!qr) return Response.json({ error: "QR code not found" }, { status: 404 });

  const sp = new URL(req.url).searchParams;
  const range = sp.get("range");
  const tz = validTimeZone(sp.get("tz"));
  const analytics = await analyticsFor(qr._id, isRange(range) ? range : "30d", tz);
  return Response.json({ qr: qrOut(qr, await shortBase(req, user.ws)), analytics });
}

/**
 * PATCH { name?, targetUrl?, active?, design?: Partial<QrDesign>, logo?: dataUrl | null }
 * The short link never changes, so printed codes keep working whatever is edited.
 */
/**
 * PATCH { name?, type?, targetUrl?, content?, utm?, group?, active?, design?, logo? }
 * The short link never changes, so printed codes keep working whatever is edited.
 */
export async function PATCH(req: Request, ctx: RouteContext<"/api/qr/[id]">) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const { qrcodes } = await cols();
  const existing = id ? await qrcodes.findOne({ _id: id, userId: user.ws }, NO_LOGO) : null;
  if (!existing) return Response.json({ error: "QR code not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const v = qrFieldsFrom(body, existing);
  if (!v.ok) return Response.json({ error: v.error }, { status: 400 });
  const qr = await qrcodes.findOneAndUpdate({ _id: existing._id }, { $set: { ...v.set, updatedAt: new Date() } }, { returnDocument: "after", ...NO_LOGO });
  if (!qr) return Response.json({ error: "QR code not found" }, { status: 404 });
  return Response.json(qrOut(qr, await shortBase(req, user.ws)));
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/qr/[id]">) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const { qrcodes, qrScans } = await cols();
  const r = id ? await qrcodes.deleteOne({ _id: id, userId: user.ws }) : { deletedCount: 0 };
  if (!r.deletedCount) return Response.json({ error: "QR code not found" }, { status: 404 });
  await qrScans.deleteMany({ qrId: id! });
  return Response.json({ ok: true });
}
