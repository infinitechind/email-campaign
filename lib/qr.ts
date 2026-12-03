import crypto from "node:crypto";
import { cols, iso, type ObjectId, type QrDoc } from "./db";
import { coord, isPrivateIp, locateIp, normaliseIp } from "./geoip";
import { withDefaults } from "./qrDesign";
import { staticPayload } from "./qrTypes";
import { emit } from "./webhooks";

/* ------------------------------------------------------------------ Validation */

const HEX = /^#[0-9a-f]{6}$/i;
export const validColor = (v: unknown): v is string => typeof v === "string" && HEX.test(v);

/** Only http(s) destinations — never javascript:, data:, etc. Returns the normalised URL or null. */
export function cleanTargetUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  let s = v.trim();
  if (!s || s.length > 2048) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`; // "example.com" → https://example.com
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname.includes(".") && u.hostname !== "localhost") return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** 7 chars of base62 ≈ 3.5e12 combinations; collisions are retried by the caller (unique index). */
const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
export function newCode(len = 7): string {
  const bytes = crypto.randomBytes(len * 2);
  let out = "";
  for (let i = 0; out.length < len && i < bytes.length; i++) if (bytes[i] < 248) out += ALPHABET[bytes[i] % 62];
  return out.length === len ? out : newCode(len);
}
export const validCode = (c: string) => /^[0-9a-zA-Z]{4,32}$/.test(c);

/* ------------------------------------------------------------------ Request parsing */

const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|discord|skype|curl|wget|python|httpclient|okhttp|go-http|java\/|headless|lighthouse|monitor|scanner|validator/i;

export function parseUserAgent(ua: string) {
  const bot = !ua || BOT_RE.test(ua);
  const tablet = /ipad|tablet|kindle|silk|playbook|(android(?!.*mobile))/i.test(ua);
  const mobile = !tablet && /mobi|iphone|ipod|android|windows phone/i.test(ua);
  const device = bot ? "Bot" : tablet ? "Tablet" : mobile ? "Mobile" : "Desktop";

  const os = /windows phone/i.test(ua)
    ? "Windows Phone"
    : /iphone|ipad|ipod/i.test(ua)
      ? "iOS"
      : /android/i.test(ua)
        ? "Android"
        : /cros/i.test(ua)
          ? "ChromeOS"
          : /windows/i.test(ua)
            ? "Windows"
            : /mac os x|macintosh/i.test(ua)
              ? "macOS"
              : /linux/i.test(ua)
                ? "Linux"
                : "Other";

  // Order matters: most UAs also contain "Chrome" and/or "Safari".
  const browsers: [RegExp, string][] = [
    [/instagram/i, "Instagram"],
    [/fban|fbav/i, "Facebook"],
    [/line\//i, "LINE"],
    [/edg(e|a|ios)?\//i, "Edge"],
    [/opr\/|opera/i, "Opera"],
    [/samsungbrowser/i, "Samsung Internet"],
    [/yabrowser/i, "Yandex"],
    [/ucbrowser/i, "UC Browser"],
    [/firefox|fxios/i, "Firefox"],
    [/crios|chrome|chromium/i, "Chrome"],
    [/safari/i, "Safari"],
  ];
  const browser = bot ? "Bot" : (browsers.find(([re]) => re.test(ua))?.[1] ?? "Other");
  return { device, os, browser, bot };
}

const UNKNOWN = "Unknown";
const header = (h: Headers, ...names: string[]) => {
  for (const n of names) {
    const v = h.get(n);
    if (v) {
      try {
        return decodeURIComponent(v).trim().slice(0, 80) || null; // Vercel URL-encodes city names
      } catch {
        return v.trim().slice(0, 80) || null;
      }
    }
  }
  return null;
};

/**
 * Visitor location. A CDN / proxy that geolocates (Cloudflare, Vercel, CloudFront) wins when it sends
 * headers; otherwise the client IP is looked up in the offline GeoLite2 databases.
 */
export async function locationFrom(
  h: Headers,
  ip: string,
): Promise<{ country: string; region: string; city: string; lat: number | null; lon: number | null }> {
  const hc = header(h, "cf-ipcountry", "x-vercel-ip-country", "cloudfront-viewer-country", "x-country-code")?.toUpperCase();
  const headerCountry = hc && /^[A-Z]{2}$/.test(hc) && !["XX", "T1"].includes(hc) ? hc : null;
  const headerRegion = header(h, "cf-region", "cloudfront-viewer-country-region-name", "x-vercel-ip-country-region");
  const headerCity = header(h, "cf-ipcity", "cloudfront-viewer-city", "x-vercel-ip-city");
  const headerLat = coord(header(h, "cf-iplatitude", "cloudfront-viewer-latitude", "x-vercel-ip-latitude"), 90);
  const headerLon = coord(header(h, "cf-iplongitude", "cloudfront-viewer-longitude", "x-vercel-ip-longitude"), 180);

  const geo = await locateIp(ip);
  const country = headerCountry ?? geo.country;
  // Only borrow region/city from GeoIP when it agrees with the country we report.
  const sameCountry = geo.country === country;
  return {
    country: country ?? UNKNOWN,
    region: (headerCountry ? headerRegion : null) ?? (sameCountry ? geo.region : null) ?? UNKNOWN,
    city: (headerCountry ? headerCity : null) ?? (sameCountry ? geo.city : null) ?? UNKNOWN,
    ...(headerCountry && headerLat !== null && headerLon !== null
      ? { lat: headerLat, lon: headerLon }
      : sameCountry
        ? { lat: geo.lat, lon: geo.lon }
        : { lat: null, lon: null }),
  };
}

export function referrerFrom(h: Headers): string {
  const r = h.get("referer");
  if (!r) return "Direct";
  try {
    return new URL(r).hostname.replace(/^www\./, "") || "Direct";
  } catch {
    return "Direct";
  }
}

const languageFrom = (h: Headers) => (h.get("accept-language") ?? "").split(",")[0]?.split(";")[0]?.trim().slice(0, 16) || "Unknown";
/**
 * Client IP from the reverse-proxy headers: the first public address in X-Forwarded-For / X-Real-IP
 * (proxies and local hops add private/loopback entries), else the first valid one.
 */
export function clientIp(h: Headers): string {
  const all = [...(h.get("x-forwarded-for") ?? "").split(","), h.get("x-real-ip") ?? ""].map(normaliseIp).filter(Boolean);
  return all.find((ip) => !isPrivateIp(ip)) ?? all[0] ?? "unknown";
}

/** Per-install random salt (stored once in meta) so visitor hashes can't be reversed into IPs. */
let saltPromise: Promise<string> | null = null;
function salt(): Promise<string> {
  return (saltPromise ??= (async () => {
    const { meta } = await cols();
    await meta.updateOne({ _id: "qrSalt" }, { $setOnInsert: { value: crypto.randomBytes(32).toString("hex") } }, { upsert: true });
    return (await meta.findOne({ _id: "qrSalt" }))!.value!;
  })().catch((e) => {
    saltPromise = null;
    throw e;
  }));
}

/** Record one scan. Never throws — a tracking failure must not block the redirect. */
export async function recordScan(qr: QrDoc, req: Request) {
  try {
    const h = req.headers;
    const ua = (h.get("user-agent") ?? "").slice(0, 512);
    const ip = clientIp(h);
    const visitor = crypto
      .createHash("sha256")
      .update(`${await salt()}|${qr._id.toHexString()}|${ip}|${ua}`)
      .digest("hex")
      .slice(0, 24);
    const { qrScans } = await cols();
    await qrScans.insertOne({
      qrId: qr._id,
      userId: qr.userId,
      at: new Date(),
      visitor,
      ...parseUserAgent(ua),
      ...(await locationFrom(h, ip)),
      language: languageFrom(h),
      referrer: referrerFrom(h),
    });
    const ua2 = parseUserAgent(ua);
    if (!ua2.bot) emit(qr.userId, "qr.scanned", { qrId: qr._id.toHexString(), code: qr.code, name: qr.name, device: ua2.device, ...(qr.emailId && { emailId: qr.emailId.toHexString() }) });
  } catch (err) {
    console.error("[qr] failed to record scan", err);
  }
}

/* ------------------------------------------------------------------ Analytics */

export const RANGES = { "7d": 7, "30d": 30, "90d": 90, all: 0 } as const;
export type Range = keyof typeof RANGES;
export const isRange = (v: string | null): v is Range => !!v && v in RANGES;

export function validTimeZone(tz: string | null): string {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** Start of the range, aligned to midnight in `tz` (days-1 days before today). null = all time. */
export function rangeStart(range: Range, tz: string): Date | null {
  const days = RANGES[range];
  if (!days) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const midnightUtc = new Date(`${today}T00:00:00Z`);
  // Offset of tz at that instant (minutes), so local midnight → UTC.
  const local = new Date(midnightUtc.toLocaleString("en-US", { timeZone: tz }));
  const utc = new Date(midnightUtc.toLocaleString("en-US", { timeZone: "UTC" }));
  const offset = local.getTime() - utc.getTime();
  return new Date(midnightUtc.getTime() - offset - (days - 1) * 864e5);
}

type Bucket = { key: string; count: number };
export type MapPoint = { lat: number; lon: number; country: string; region: string; city: string; count: number };
/** Region / city buckets carry their parent place so the UI can label "Pune, Maharashtra, IN". */
type PlaceBucket = Bucket & { country: string; region?: string };
export type Analytics = {
  total: number;
  unique: number;
  bots: number;
  first_scan: string | null;
  last_scan: string | null;
  daily: { date: string; scans: number; unique: number }[];
  hourly: number[]; // 24 buckets, local hour
  device: Bucket[];
  os: Bucket[];
  browser: Bucket[];
  country: Bucket[];
  region: PlaceBucket[];
  city: PlaceBucket[];
  referrer: Bucket[];
  language: Bucket[];
  /** Every country (not just the top 10) plus coordinate clusters, for the map. */
  map: { countries: Bucket[]; points: MapPoint[]; located: number };
  recent: { at: string; device: string; os: string; browser: string; country: string; region: string; city: string; referrer: string; new_visitor: boolean }[];
};

const group = (field: string, limit = 8) => [
  { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  { $sort: { count: -1, _id: 1 } },
  { $limit: limit },
  { $project: { _id: 0, key: "$_id", count: 1 } },
];

export async function analyticsFor(qrId: ObjectId, range: Range, tz: string): Promise<Analytics> {
  const { qrScans } = await cols();
  const since = rangeStart(range, tz);
  const match = { qrId, ...(since ? { at: { $gte: since } } : {}) };

  const [r] = await qrScans
    .aggregate<{
      totals: { total: number; unique: number; first: Date; last: Date }[];
      bots: { n: number }[];
      daily: { date: string; scans: number; unique: number }[];
      hourly: { hour: number; count: number }[];
      device: Bucket[];
      os: Bucket[];
      browser: Bucket[];
      country: Bucket[];
      region: PlaceBucket[];
      city: PlaceBucket[];
      referrer: Bucket[];
      language: Bucket[];
      mapCountries: Bucket[];
      mapPoints: MapPoint[];
      recent: { at: Date; device: string; os: string; browser: string; country: string; region?: string; city?: string; referrer: string; visitor: string }[];
    }>([
      { $match: match },
      {
        $facet: {
          bots: [{ $match: { bot: true } }, { $count: "n" }],
          totals: [
            { $match: { bot: false } },
            { $group: { _id: "$visitor", n: { $sum: 1 }, first: { $min: "$at" }, last: { $max: "$at" } } },
            { $group: { _id: null, total: { $sum: "$n" }, unique: { $sum: 1 }, first: { $min: "$first" }, last: { $max: "$last" } } },
          ],
          daily: [
            { $match: { bot: false } },
            { $group: { _id: { d: { $dateToString: { date: "$at", format: "%Y-%m-%d", timezone: tz } }, v: "$visitor" }, n: { $sum: 1 } } },
            { $group: { _id: "$_id.d", scans: { $sum: "$n" }, unique: { $sum: 1 } } },
            { $project: { _id: 0, date: "$_id", scans: 1, unique: 1 } },
            { $sort: { date: 1 } },
          ],
          hourly: [
            { $match: { bot: false } },
            { $group: { _id: { $hour: { date: "$at", timezone: tz } }, count: { $sum: 1 } } },
            { $project: { _id: 0, hour: "$_id", count: 1 } },
          ],
          device: [{ $match: { bot: false } }, ...group("device")],
          os: [{ $match: { bot: false } }, ...group("os")],
          browser: [{ $match: { bot: false } }, ...group("browser")],
          country: [{ $match: { bot: false } }, ...group("country", 10)],
          region: [
            { $match: { bot: false } },
            { $group: { _id: { c: "$country", r: { $ifNull: ["$region", "Unknown"] } }, count: { $sum: 1 } } },
            { $sort: { count: -1, "_id.r": 1 } },
            { $limit: 10 },
            { $project: { _id: 0, key: "$_id.r", country: "$_id.c", count: 1 } },
          ],
          city: [
            { $match: { bot: false } },
            {
              $group: {
                _id: { c: "$country", r: { $ifNull: ["$region", "Unknown"] }, ci: { $ifNull: ["$city", "Unknown"] } },
                count: { $sum: 1 },
              },
            },
            { $sort: { count: -1, "_id.ci": 1 } },
            { $limit: 10 },
            { $project: { _id: 0, key: "$_id.ci", region: "$_id.r", country: "$_id.c", count: 1 } },
          ],
          referrer: [{ $match: { bot: false } }, ...group("referrer")],
          mapCountries: [{ $match: { bot: false } }, ...group("country", 300)],
          mapPoints: [
            { $match: { bot: false, lat: { $type: "number" }, lon: { $type: "number" } } },
            {
              $group: {
                _id: { lat: "$lat", lon: "$lon", c: "$country", r: { $ifNull: ["$region", "Unknown"] }, ci: { $ifNull: ["$city", "Unknown"] } },
                count: { $sum: 1 },
              },
            },
            { $sort: { count: -1 } },
            { $limit: 1000 },
            { $project: { _id: 0, lat: "$_id.lat", lon: "$_id.lon", country: "$_id.c", region: "$_id.r", city: "$_id.ci", count: 1 } },
          ],
          language: [{ $match: { bot: false } }, ...group("language")],
          recent: [{ $match: { bot: false } }, { $sort: { at: -1 } }, { $limit: 25 }],
        },
      },
    ])
    .toArray();

  // "New visitor" in the recent list = this is the visitor's first scan of this code ever.
  const recentVisitors = [...new Set(r.recent.map((s) => s.visitor))];
  const firstSeen = new Map<string, Date>();
  if (recentVisitors.length) {
    const rows = await qrScans
      .aggregate<{ _id: string; first: Date }>([
        { $match: { qrId, bot: false, visitor: { $in: recentVisitors } } },
        { $group: { _id: "$visitor", first: { $min: "$at" } } },
      ])
      .toArray();
    for (const row of rows) firstSeen.set(row._id, row.first);
  }

  // Fill missing days with zeros so the chart has a continuous axis.
  const daily: Analytics["daily"] = [];
  const byDate = new Map(r.daily.map((d) => [d.date, d]));
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  const start = since ?? r.totals[0]?.first ?? null;
  if (start) {
    // Step in 6h increments (robust to DST) and keep each local date once.
    const seen = new Set<string>();
    for (let t = start.getTime(); t <= Date.now(); t += 6 * 36e5) {
      const key = fmt.format(new Date(t));
      if (seen.has(key)) continue;
      seen.add(key);
      daily.push(byDate.get(key) ?? { date: key, scans: 0, unique: 0 });
    }
    const todayKey = fmt.format(new Date());
    if (!seen.has(todayKey)) daily.push(byDate.get(todayKey) ?? { date: todayKey, scans: 0, unique: 0 });
  }

  const hourly = Array.from({ length: 24 }, () => 0);
  for (const h of r.hourly) hourly[h.hour] = h.count;

  const t = r.totals[0];
  return {
    total: t?.total ?? 0,
    unique: t?.unique ?? 0,
    bots: r.bots[0]?.n ?? 0,
    first_scan: iso(t?.first),
    last_scan: iso(t?.last),
    daily,
    hourly,
    device: r.device,
    os: r.os,
    browser: r.browser,
    country: r.country,
    region: r.region,
    city: r.city,
    referrer: r.referrer,
    language: r.language,
    map: { countries: r.mapCountries, points: r.mapPoints, located: r.mapPoints.reduce((n, p) => n + p.count, 0) },
    recent: r.recent.map((s) => ({
      at: s.at.toISOString(),
      device: s.device,
      os: s.os,
      browser: s.browser,
      country: s.country,
      region: s.region ?? "Unknown",
      city: s.city ?? "Unknown",
      referrer: s.referrer,
      new_visitor: firstSeen.get(s.visitor)?.getTime() === s.at.getTime(),
    })),
  };
}

/* ------------------------------------------------------------------ API shape */

/* ------------------------------------------------------------------ Logo */

export const MAX_LOGO_BYTES = 300 * 1024;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * `logo` in a create/update body: a data:image/png;base64 URL (the browser re-encodes any upload to PNG),
 * null to remove, or absent to keep. Only real, reasonably sized PNGs are accepted.
 */
export function parseLogo(v: unknown): { ok: true; value: Buffer | null } | { ok: false; error: string } {
  if (v === null) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, error: "Logo must be an image" };
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(v);
  if (!m) return { ok: false, error: "Logo must be a PNG image" };
  const buf = Buffer.from(m[1], "base64");
  if (buf.length > MAX_LOGO_BYTES) return { ok: false, error: "Logo is too large (max 300 KB)" };
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG) || buf.toString("latin1", 12, 16) !== "IHDR") return { ok: false, error: "Logo is not a valid PNG" };
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (!w || !h || w > 2048 || h > 2048) return { ok: false, error: "Logo must be at most 2048×2048 px" };
  return { ok: true, value: buf };
}

/** Projection for every QR read except the logo endpoint: never load logo bytes. */
export const NO_LOGO = { projection: { logo: 0 } } as const;

export const qrOut = (q: QrDoc, base: string, stats?: { total: number; unique: number; last: Date | null; week: number }) => ({
  id: q._id.toHexString(),
  name: q.name,
  code: q.code,
  short_url: `${base}/q/${q.code}`,
  /** What the QR image encodes: the short link, or the raw payload for static types (Wi-Fi). */
  encoded: staticPayload(q.type, q.content) ?? `${base}/q/${q.code}`,
  type: q.type ?? "url",
  content: q.content ?? null,
  utm: q.utm ?? null,
  group: q.group ?? null,
  target_url: q.targetUrl,
  active: q.active,
  fg: q.fg,
  bg: q.bg,
  design: withDefaults({ fg: q.fg, bg: q.bg, ...q.design }),
  logo_url: q.logoVersion ? `/api/qr/${q._id.toHexString()}/logo?v=${q.logoVersion}` : null,
  created_at: iso(q.createdAt),
  updated_at: iso(q.updatedAt),
  ...(stats && { scans: stats.total, unique: stats.unique, scans_7d: stats.week, last_scan: iso(stats.last) }),
});
