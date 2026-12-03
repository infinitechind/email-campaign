import { cols } from "@/lib/db";
import { recordEvent } from "@/lib/events";
import { readEmailToken } from "@/lib/mailer";

// 1×1 transparent GIF
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/** Open-tracking pixel: /o/<token>.gif. Always returns the image, even for bad tokens. */
export async function GET(req: Request, ctx: RouteContext<"/o/[file]">) {
  const token = (await ctx.params).file.replace(/\.gif$/, "");
  const emailId = await readEmailToken("open", token);
  if (emailId) {
    const { emails, campaigns } = await cols();
    const email = await emails.findOne({ _id: emailId });
    const campaign = email && (await campaigns.findOne({ _id: email.campaignId }));
    if (email && campaign) await recordEvent("open", email, campaign, req);
  }
  return new Response(new Uint8Array(GIF), { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, no-cache, must-revalidate, private" } });
}
