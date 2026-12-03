declare module "geoip-country" {
  export type Lookup = { country: string; name: string; continent: string; continent_name: string } | null;
  export function lookup(ip: string | number): Lookup;
  const geoip: { lookup: typeof lookup };
  export default geoip;
}
