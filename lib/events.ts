import { cols, type CampaignDoc, type EmailDoc } from "./db";
import { clientIp, locationFrom, parseUserAgent } from "./qr";
import { emit } from "./webhooks";

/**
 * Record an open or click. Bots / link scanners (security gateways often fetch every link) are stored
 * but never counted, so they don't inflate rates or decide A/B tests.
 */
export async function recordEvent(type: "open" | "click", email: EmailDoc, campaign: CampaignDoc, req: Request, url?: string) {
  try {
    const h = req.headers;
    const ua = parseUserAgent((h.get("user-agent") ?? "").slice(0, 512));
    const loc = await locationFrom(h, clientIp(h));
    const now = new Date();
    const { events, emails } = await cols();
    await events.insertOne({
      workspaceId: campaign.userId!,
      campaignId: campaign._id,
      emailId: email._id,
      type,
      url: url ?? null,
      at: now,
      device: ua.device,
      os: ua.os,
      browser: ua.browser,
      ...loc,
      bot: ua.bot,
    });
    if (ua.bot) return;
    // A click proves the email was opened even when images (the open pixel) were blocked.
    const set: Record<string, Date> = {};
    if (!email.openedAt) set.openedAt = now;
    if (type === "click" && !email.clickedAt) set.clickedAt = now;
    await emails.updateOne({ _id: email._id }, { $inc: { [type === "open" ? "opens" : "clicks"]: 1 }, ...(Object.keys(set).length && { $set: set }) });
    emit(campaign.userId!, type === "open" ? "email.opened" : "email.clicked", {
      emailId: email._id.toHexString(),
      campaignId: campaign._id.toHexString(),
      to: email.to,
      ...(url && { url }),
      first: type === "open" ? !email.openedAt : !email.clickedAt,
    });
  } catch (err) {
    console.error("[events] failed to record", type, err);
  }
}
