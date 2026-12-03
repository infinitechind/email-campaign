import crypto from "node:crypto";
import { cols } from "./db";

/**
 * Server secret for signing public links (unsubscribe, click/open tracking).
 * APP_SECRET if set, otherwise a random value generated once and stored in the database.
 */
let secretPromise: Promise<Buffer> | null = null;
export function appSecret(): Promise<Buffer> {
  if (process.env.APP_SECRET) return Promise.resolve(Buffer.from(process.env.APP_SECRET));
  return (secretPromise ??= (async () => {
    const { meta } = await cols();
    await meta.updateOne({ _id: "appSecret" }, { $setOnInsert: { value: crypto.randomBytes(32).toString("hex") } }, { upsert: true });
    return Buffer.from((await meta.findOne({ _id: "appSecret" }))!.value!, "hex");
  })().catch((e) => {
    secretPromise = null;
    throw e;
  }));
}

const mac = async (kind: string, data: Buffer) => crypto.createHmac("sha256", await appSecret()).update(kind).update(data).digest().subarray(0, 12);

/** Compact signed token: base64url(payload) + "." + base64url(mac). `kind` separates token types. */
export async function signToken(kind: string, payload: Buffer): Promise<string> {
  return `${payload.toString("base64url")}.${(await mac(kind, payload)).toString("base64url")}`;
}

export async function verifyToken(kind: string, token: string): Promise<Buffer | null> {
  const m = /^([A-Za-z0-9_-]{1,200})\.([A-Za-z0-9_-]{16})$/.exec(token);
  if (!m) return null;
  const payload = Buffer.from(m[1], "base64url");
  const expected = await mac(kind, payload);
  const got = Buffer.from(m[2], "base64url");
  return got.length === expected.length && crypto.timingSafeEqual(got, expected) ? payload : null;
}
