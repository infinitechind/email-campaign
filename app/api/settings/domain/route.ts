import crypto from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { requireUser } from "@/lib/auth";
import { cols } from "@/lib/db";
import { forgetBase } from "@/lib/mailer";
import { requireFeature } from "@/lib/plans";
import { audit } from "@/lib/workspace";

const HOST_RE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const txtName = (host: string) => `_bulkmailer.${host}`;

/** The workspace's custom short-link domain and what DNS records to create. */
export async function GET() {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const ws = await (await cols()).workspaces.findOne({ _id: user.ws }, { projection: { shortDomain: 1 } });
  const d = ws?.shortDomain;
  const app = process.env.APP_URL ? new URL(process.env.APP_URL).host : null;
  return Response.json(
    d
      ? { host: d.host, verified: d.verified, verifiedAt: d.verifiedAt, records: [{ type: "TXT", name: txtName(d.host), value: d.token }, { type: "CNAME", name: d.host, value: app ?? "your app's hostname" }] }
      : null,
  );
}

/** { host } — set (or change) the domain; it must be verified before it's used. */
export async function PUT(req: Request) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const denied = await requireFeature(user.ws, "customDomain");
  if (denied) return denied;
  const host = String(((await req.json().catch(() => ({}))) as { host?: string }).host ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!HOST_RE.test(host)) return Response.json({ error: "Enter a domain like go.yourbrand.com" }, { status: 400 });
  if (process.env.APP_URL && new URL(process.env.APP_URL).host === host) return Response.json({ error: "That's this app's own domain" }, { status: 400 });
  const { workspaces } = await cols();
  if (await workspaces.findOne({ _id: { $ne: user.ws }, "shortDomain.host": host })) return Response.json({ error: "That domain is used by another workspace" }, { status: 409 });
  const token = `bulkmailer-verify=${crypto.randomBytes(12).toString("hex")}`;
  await workspaces.updateOne({ _id: user.ws }, { $set: { shortDomain: { host, token, verified: false, verifiedAt: null } } });
  forgetBase(user.ws);
  await audit(user.ws, user._id, "domain.set", host);
  return Response.json({ ok: true });
}

/** Check the TXT record and mark the domain verified. */
export async function POST() {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const { workspaces } = await cols();
  const ws = await workspaces.findOne({ _id: user.ws }, { projection: { shortDomain: 1 } });
  const d = ws?.shortDomain;
  if (!d) return Response.json({ error: "Add a domain first" }, { status: 400 });
  let found: string[] = [];
  try {
    found = (await resolveTxt(txtName(d.host))).map((r) => r.join(""));
  } catch (e) {
    return Response.json({ verified: false, error: `No TXT record found at ${txtName(d.host)} yet (${(e as NodeJS.ErrnoException).code ?? "lookup failed"}). DNS changes can take a while.` });
  }
  if (!found.includes(d.token)) return Response.json({ verified: false, error: `TXT record found but it doesn't match. Expected: ${d.token}` });
  await workspaces.updateOne({ _id: user.ws }, { $set: { "shortDomain.verified": true, "shortDomain.verifiedAt": new Date() } });
  forgetBase(user.ws);
  await audit(user.ws, user._id, "domain.verified", d.host);
  return Response.json({ verified: true });
}

export async function DELETE() {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  await (await cols()).workspaces.updateOne({ _id: user.ws }, { $set: { shortDomain: null } });
  forgetBase(user.ws);
  await audit(user.ws, user._id, "domain.removed");
  return Response.json({ ok: true });
}
