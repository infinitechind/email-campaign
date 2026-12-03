import net from "node:net";
import path from "node:path";

/**
 * Offline IP geolocation — no IP ever leaves this server.
 *
 *  - Country: GeoLite2 Country via `geoip-country` (refreshed on npm ~daily: `npm update geoip-country`).
 *  - Region + city: GeoLite2 City via `@ip-location-db/geolite2-city-mmdb`, read with `maxmind`.
 *    Set GEOIP_CITY_DB to use your own MaxMind GeoLite2-City.mmdb / GeoIP2-City.mmdb instead
 *    (e.g. one kept fresh by MaxMind's geoipupdate).
 *
 * This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com.
 */

/** lat/lon are the city's (or region's) approximate centre from the database — never the visitor's exact position. */
export type Location = { country: string | null; region: string | null; city: string | null; lat: number | null; lon: number | null };

/* ------------------------------------------------------------------ IP helpers */

/** Normalise "1.2.3.4:5678", "[::1]:80" and IPv4-mapped "::ffff:1.2.3.4" to a bare IP; "" if invalid. */
export function normaliseIp(raw: string): string {
  let ip = raw.trim();
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(ip);
  if (bracketed) ip = bracketed[1];
  else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(":"));
  ip = ip.replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, "$1");
  return net.isIP(ip) ? ip : "";
}

const PRIVATE = new net.BlockList();
for (const [a, p] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16]] as const)
  PRIVATE.addSubnet(a, p, "ipv4");
for (const [a, p] of [["::", 127], ["fc00::", 7], ["fe80::", 10]] as const) PRIVATE.addSubnet(a, p, "ipv6");

/** True for loopback, link-local and private-network addresses. */
export const isPrivateIp = (ip: string) => PRIVATE.check(ip, net.isIPv6(ip) ? "ipv6" : "ipv4");

/* ------------------------------------------------------------------ Databases (lazy-loaded on first scan) */

type GeoIp = typeof import("geoip-country").default;

/** ip-location-db's flattened records, or MaxMind's official nested GeoIP2/GeoLite2 City records. */
type CityRecord = {
  country_code?: string;
  state1?: string;
  city?: string | { names?: Record<string, string> };
  country?: { iso_code?: string };
  subdivisions?: { names?: Record<string, string> }[];
  latitude?: number;
  longitude?: number;
  location?: { latitude?: number; longitude?: number };
};

let countryDb: Promise<GeoIp | null> | null = null;
function loadCountryDb() {
  return (countryDb ??= import("geoip-country").then(
    (m) => m.default ?? (m as unknown as GeoIp),
    (err) => {
      console.error("[geoip] country database unavailable", err);
      return null;
    },
  ));
}

/** Typed loosely: maxmind's types only model MaxMind's own record shape, not ip-location-db's flattened one. */
type CityReader = { get(ip: string): unknown };
let cityDbs: Promise<{ v4: CityReader | null; v6: CityReader | null }> | null = null;
function loadCityDbs() {
  return (cityDbs ??= (async () => {
    const { open } = await import("maxmind");
    const tryOpen = async (file: string): Promise<CityReader | null> => {
      try {
        return await open(file);
      } catch (err) {
        console.error(`[geoip] city database unavailable (${file}); regions/cities will show as Unknown`, (err as Error).message);
        return null;
      }
    };
    if (process.env.GEOIP_CITY_DB) {
      const one = await tryOpen(process.env.GEOIP_CITY_DB); // official MaxMind files cover IPv4 + IPv6
      return { v4: one, v6: one };
    }
    const dir = path.join(process.cwd(), "node_modules", "@ip-location-db", "geolite2-city-mmdb");
    const [v4, v6] = await Promise.all([tryOpen(path.join(dir, "geolite2-city-ipv4.mmdb")), tryOpen(path.join(dir, "geolite2-city-ipv6.mmdb"))]);
    return { v4, v6 };
  })());
}

const clean = (s: unknown) => (typeof s === "string" && s.trim() ? s.trim().slice(0, 80) : null);
/** Valid coordinate rounded to 2 decimals (~1 km), else null. */
export const coord = (v: unknown, limit: number) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= limit ? Math.round(n * 100) / 100 : null;
};
const code = (s: unknown) => (typeof s === "string" && /^[A-Z]{2}$/.test(s) ? s : null);

function readCity(r: CityRecord | null): Location | null {
  if (!r) return null;
  const city = typeof r.city === "string" ? r.city : r.city?.names?.en;
  return {
    country: code(r.country_code ?? r.country?.iso_code),
    region: clean(r.state1 ?? r.subdivisions?.[0]?.names?.en),
    city: clean(city),
    lat: coord(r.latitude ?? r.location?.latitude, 90),
    lon: coord(r.longitude ?? r.location?.longitude, 180),
  };
}

/* ------------------------------------------------------------------ Lookup */

/** Country, region and city for a public IP. Fields are null when unknown (private IPs → all null). */
export async function locateIp(ip: string): Promise<Location> {
  const none: Location = { country: null, region: null, city: null, lat: null, lon: null };
  const addr = normaliseIp(ip);
  if (!addr || isPrivateIp(addr)) return none;

  const [geo, cities] = await Promise.all([loadCountryDb(), loadCityDbs()]);
  let country: string | null = null;
  try {
    country = code(geo?.lookup(addr)?.country);
  } catch {
    /* ignore */
  }
  let place: Location | null = null;
  try {
    place = readCity(((net.isIPv6(addr) ? cities.v6 : cities.v4)?.get(addr) as CityRecord | null | undefined) ?? null);
  } catch {
    /* ignore */
  }

  if (!place) return { ...none, country };
  if (!country) return place;
  // The two databases are refreshed on different schedules; only trust region/city when they agree on the country.
  return place.country === country ? { ...place, country } : { ...none, country };
}

/** Country code only (kept for callers that don't need region/city). */
export async function countryForIp(ip: string): Promise<string | null> {
  return (await locateIp(ip)).country;
}
