import { requireUser } from "@/lib/auth";
import { cols, oid } from "@/lib/db";
import { validTimeZone } from "@/lib/qr";

const group = (field: string, limit = 8) => [
  { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  { $sort: { count: -1, _id: 1 } },
  { $limit: limit },
  { $project: { _id: 0, key: "$_id", count: 1 } },
];

/** Engagement analytics for a campaign: rates, timeline, links, devices, locations, A/B and QR results. */
export async function GET(req: Request, ctx: RouteContext<"/api/campaigns/[id]/analytics">) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const { campaigns, emails, events, qrScans, qrcodes } = await cols();
  const c = id ? await campaigns.findOne({ _id: id, userId: user.ws }, { projection: { body: 0 } }) : null;
  if (!c) return Response.json({ error: "Campaign not found" }, { status: 404 });
  const tz = validTimeZone(new URL(req.url).searchParams.get("tz"));

  const [totals] = await emails
    .aggregate<{ sent: number; opened: number; clicked: number; bounced: number; opens: number; clicks: number }>([
      { $match: { campaignId: c._id } },
      {
        $group: {
          _id: null,
          sent: { $sum: { $cond: [{ $eq: ["$status", "sent"] }, 1, 0] } },
          opened: { $sum: { $cond: [{ $ifNull: ["$openedAt", false] }, 1, 0] } },
          clicked: { $sum: { $cond: [{ $ifNull: ["$clickedAt", false] }, 1, 0] } },
          bounced: { $sum: { $cond: [{ $eq: ["$bounce", "hard"] }, 1, 0] } },
          opens: { $sum: { $ifNull: ["$opens", 0] } },
          clicks: { $sum: { $ifNull: ["$clicks", 0] } },
        },
      },
    ])
    .toArray();

  const [facets] = await events
    .aggregate<{
      timeline: { t: string; type: string; n: number }[];
      links: { url: string; clicks: number; unique: number }[];
      device: { key: string; count: number }[];
      os: { key: string; count: number }[];
      browser: { key: string; count: number }[];
      country: { key: string; count: number }[];
      points: { lat: number; lon: number; country: string; region: string; city: string; count: number }[];
      bots: { n: number }[];
    }>([
      { $match: { campaignId: c._id } },
      {
        $facet: {
          bots: [{ $match: { bot: true } }, { $count: "n" }],
          timeline: [
            { $match: { bot: false } },
            { $group: { _id: { t: { $dateToString: { date: "$at", format: "%Y-%m-%dT%H:00", timezone: tz } }, type: "$type" }, n: { $sum: 1 } } },
            { $project: { _id: 0, t: "$_id.t", type: "$_id.type", n: 1 } },
            { $sort: { t: 1 } },
          ],
          links: [
            { $match: { bot: false, type: "click" } },
            { $group: { _id: { url: "$url", e: "$emailId" }, n: { $sum: 1 } } },
            { $group: { _id: "$_id.url", clicks: { $sum: "$n" }, unique: { $sum: 1 } } },
            { $sort: { clicks: -1 } },
            { $limit: 20 },
            { $project: { _id: 0, url: "$_id", clicks: 1, unique: 1 } },
          ],
          device: [{ $match: { bot: false } }, ...group("device")],
          os: [{ $match: { bot: false } }, ...group("os")],
          browser: [{ $match: { bot: false } }, ...group("browser")],
          country: [{ $match: { bot: false } }, ...group("country", 300)],
          points: [
            { $match: { bot: false, lat: { $type: "number" } } },
            { $group: { _id: { lat: "$lat", lon: "$lon", c: "$country", r: "$region", ci: "$city" }, count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 1000 },
            { $project: { _id: 0, lat: "$_id.lat", lon: "$_id.lon", country: "$_id.c", region: "$_id.r", city: "$_id.ci", count: 1 } },
          ],
        },
      },
    ])
    .toArray();

  // A/B: per-variant results among the test sample.
  let ab = null;
  if (c.ab) {
    const rows = await emails
      .aggregate<{ _id: number; sent: number; opened: number; clicked: number }>([
        { $match: { campaignId: c._id, abTest: true, status: "sent" } },
        { $group: { _id: "$variant", sent: { $sum: 1 }, opened: { $sum: { $cond: [{ $ifNull: ["$openedAt", false] }, 1, 0] } }, clicked: { $sum: { $cond: [{ $ifNull: ["$clickedAt", false] }, 1, 0] } } } },
      ])
      .toArray();
    ab = {
      ...c.ab,
      variants: c.ab.subjects.map((subject, i) => {
        const r = rows.find((x) => x._id === i);
        return { subject, sent: r?.sent ?? 0, opened: r?.opened ?? 0, clicked: r?.clicked ?? 0 };
      }),
    };
  }

  // Personal QR codes: how many recipients scanned theirs.
  let qr = null;
  if (c.qr) {
    const codes = await qrcodes.find({ campaignId: c._id }, { projection: { _id: 1 } }).toArray();
    const ids = codes.map((q) => q._id);
    const [s] = await qrScans
      .aggregate<{ scans: number; people: number }>([{ $match: { qrId: { $in: ids }, bot: false } }, { $group: { _id: "$qrId", n: { $sum: 1 } } }, { $group: { _id: null, scans: { $sum: "$n" }, people: { $sum: 1 } } }])
      .toArray();
    qr = { generated: ids.length, scanned: s?.people ?? 0, scans: s?.scans ?? 0 };
  }

  const t = totals ?? { sent: 0, opened: 0, clicked: 0, bounced: 0, opens: 0, clicks: 0 };
  return Response.json({
    ...t,
    tracking: c.track ?? { opens: false, clicks: false },
    bots: facets?.bots[0]?.n ?? 0,
    timeline: facets?.timeline ?? [],
    links: facets?.links ?? [],
    device: facets?.device ?? [],
    os: facets?.os ?? [],
    browser: facets?.browser ?? [],
    map: {
      countries: facets?.country ?? [],
      points: facets?.points ?? [],
      located: (facets?.points ?? []).reduce((n, p) => n + p.count, 0),
    },
    ab,
    qr,
  });
}
