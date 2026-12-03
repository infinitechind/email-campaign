import { appUrl, requireUser } from "@/lib/auth";
import { cols, oid } from "@/lib/db";
import { isRange, rangeStart, validTimeZone } from "@/lib/qr";

/** Quote a CSV cell; neutralise spreadsheet formula injection. */
function cell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const utc = (d: Date) => d.toISOString().replace("T", " ").slice(0, 19);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "qr";

/**
 * GET /api/qr/:id/report?range=30d&tz=…&bots=1
 * CSV: a summary block, then one row per scan (newest first). Bots excluded unless bots=1.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/qr/[id]/report">) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const { qrcodes, qrScans } = await cols();
  const qr = id ? await qrcodes.findOne({ _id: id, userId: user.ws }) : null;
  if (!qr) return Response.json({ error: "QR code not found" }, { status: 404 });

  const sp = new URL(req.url).searchParams;
  const rangeParam = sp.get("range");
  const range = isRange(rangeParam) ? rangeParam : "all";
  const tz = validTimeZone(sp.get("tz"));
  const bots = sp.get("bots") === "1";
  const since = rangeStart(range, tz);
  const scans = await qrScans
    .find({ qrId: qr._id, ...(since ? { at: { $gte: since } } : {}), ...(bots ? {} : { bot: false }) })
    .sort({ at: -1 })
    .toArray();

  const localFmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  const human = scans.filter((s) => !s.bot);
  const unique = new Set(human.map((s) => s.visitor)).size;

  // Visitor numbers instead of hashes: "visitor 1" = first person seen in this report.
  const visitorNo = new Map<string, number>();
  for (const s of [...scans].reverse()) if (!visitorNo.has(s.visitor)) visitorNo.set(s.visitor, visitorNo.size + 1);

  const lines = [
    ["QR code", qr.name],
    ["Short link", `${appUrl(req)}/q/${qr.code}`],
    ["Destination", qr.targetUrl],
    ["Status", qr.active ? "Active" : "Paused"],
    ["Range", range === "all" ? "All time" : `Last ${range.replace("d", " days")}`],
    ["Time zone", tz],
    ["Scans", human.length],
    ["Unique visitors", unique],
    ...(bots ? [["Bot / preview hits", scans.length - human.length]] : []),
    ["Generated (UTC)", utc(new Date())],
    [],
    ["scanned_at_utc", `scanned_at_local`, "visitor", "device", "os", "browser", "country", "region", "city", "language", "referrer", ...(bots ? ["bot"] : [])],
    ...scans.map((s) => [
      utc(s.at),
      localFmt.format(s.at).replace(",", ""),
      `visitor ${visitorNo.get(s.visitor)}`,
      s.device,
      s.os,
      s.browser,
      s.country,
      s.region ?? "Unknown",
      s.city ?? "Unknown",
      s.language,
      s.referrer,
      ...(bots ? [s.bot ? "yes" : "no"] : []),
    ]),
  ].map((row) => row.map(cell).join(","));

  const filename = `qr-${slug(qr.name)}-${range}-scans-${new Date().toISOString().slice(0, 10)}.csv`;
  return new Response("﻿" + lines.join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
