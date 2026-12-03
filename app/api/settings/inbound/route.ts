import crypto from "node:crypto";
import { appUrl, requireUser } from "@/lib/auth";
import { cols } from "@/lib/db";
import { audit } from "@/lib/workspace";

/** The workspace's inbound bounce/complaint webhook URL (created on first request). */
export async function GET(req: Request) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const { workspaces } = await cols();
  let w = await workspaces.findOne({ _id: user.ws }, { projection: { inboundToken: 1 } });
  if (!w?.inboundToken) {
    await workspaces.updateOne({ _id: user.ws, inboundToken: { $in: [null, undefined] } } as never, { $set: { inboundToken: crypto.randomBytes(24).toString("base64url") } });
    w = await workspaces.findOne({ _id: user.ws }, { projection: { inboundToken: 1 } });
  }
  return Response.json({ url: `${appUrl(req)}/api/hooks/events/${w!.inboundToken}` });
}

/** Rotate the token (the old URL stops working). */
export async function POST(req: Request) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const token = crypto.randomBytes(24).toString("base64url");
  await (await cols()).workspaces.updateOne({ _id: user.ws }, { $set: { inboundToken: token } });
  await audit(user.ws, user._id, "settings.inbound_rotated");
  return Response.json({ url: `${appUrl(req)}/api/hooks/events/${token}` });
}
