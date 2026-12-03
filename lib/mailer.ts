import QRCode from "qrcode";
import type { SendMailOptions } from "nodemailer";
import { cols, ObjectId, type CampaignDoc, type EmailDoc, type Utm } from "./db";
import { newCode } from "./qr";
import { placeholders, render } from "./render";
import { signToken, verifyToken } from "./secret";

/* ------------------------------------------------------------------ Public base URL */

const appBase = () => (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, "");

const baseCache = new Map<string, { at: number; base: string }>();
/** Base URL for a workspace's public links: its verified custom short domain, else APP_URL. */
export async function publicBase(workspaceId: ObjectId | null): Promise<string> {
  if (!workspaceId) return appBase();
  const key = workspaceId.toHexString();
  const hit = baseCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.base;
  const ws = await (await cols()).workspaces.findOne({ _id: workspaceId }, { projection: { shortDomain: 1 } });
  const base = ws?.shortDomain?.verified ? `https://${ws.shortDomain.host}` : appBase();
  baseCache.set(key, { at: Date.now(), base });
  return base;
}
export const forgetBase = (workspaceId: ObjectId) => baseCache.delete(workspaceId.toHexString());

/* ------------------------------------------------------------------ Signed tokens */

export const clickToken = (emailId: ObjectId, index: number) => {
  const b = Buffer.alloc(14);
  emailId.id.forEach((x, i) => (b[i] = x));
  b.writeUInt16BE(index, 12);
  return signToken("click", b);
};
export const openToken = (emailId: ObjectId) => signToken("open", Buffer.from(emailId.id));
export const unsubToken = (emailId: ObjectId) => signToken("unsub", Buffer.from(emailId.id));

export async function readClickToken(t: string): Promise<{ emailId: ObjectId; index: number } | null> {
  const b = await verifyToken("click", t);
  return b && b.length === 14 ? { emailId: new ObjectId(b.subarray(0, 12)), index: b.readUInt16BE(12) } : null;
}
export async function readEmailToken(kind: "open" | "unsub", t: string): Promise<ObjectId | null> {
  const b = await verifyToken(kind, t);
  return b && b.length === 12 ? new ObjectId(b) : null;
}

/* ------------------------------------------------------------------ Links */

const LINK_RE = /(<a\b[^>]*?\bhref\s*=\s*)(["'])(.*?)\2/gi;
const decodeEntities = (s: string) => s.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** http(s) links in rendered HTML, in order (unsubscribe links excluded). These indexes are what click tokens refer to. */
export function trackableLinks(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(LINK_RE)) {
    const url = decodeEntities(m[3].trim());
    if (/^https?:\/\//i.test(url) && !/\/u\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{16}$/.test(url)) out.push(url);
  }
  return out;
}

/** Add utm_* parameters (without overriding ones already present). */
export function withUtm(url: string, utm: Utm | null | undefined): string {
  if (!utm) return url;
  try {
    const u = new URL(url);
    for (const [k, v] of Object.entries(utm)) if (v && !u.searchParams.has(`utm_${k}`)) u.searchParams.set(`utm_${k}`, v);
    return u.toString();
  } catch {
    return url;
  }
}

/* ------------------------------------------------------------------ Compose */

const recipientData = (email: EmailDoc) => email.data ?? {};

/** The subject this email gets (A/B variant if any). */
export function subjectFor(email: EmailDoc, campaign: CampaignDoc): string {
  const subj = campaign.ab && email.variant != null ? (campaign.ab.subjects[email.variant] ?? campaign.subject) : campaign.subject;
  return render(subj, recipientData(email));
}

/** The body as rendered for this recipient, before link rewriting (deterministic → used to resolve click tokens). */
export function renderedBody(email: EmailDoc, campaign: CampaignDoc, extra: Record<string, string>): string {
  const body = campaign.body.replace(/\{\{\s*qr\s*\}\}/gi, extra.__qr_img ?? "");
  return render(body, { ...recipientData(email), ...extra }, true);
}

/** Create (once) the recipient's personal QR code; returns its short URL. */
async function personalQr(email: EmailDoc, campaign: CampaignDoc, base: string): Promise<string | null> {
  if (!campaign.qr) return null;
  const { qrcodes, emails } = await cols();
  let qr: { _id: ObjectId; code: string } | null = email.qrId ? await qrcodes.findOne<{ _id: ObjectId; code: string }>({ _id: email.qrId }, { projection: { code: 1 } }) : null;
  if (!qr) {
    const target = render(campaign.qr.targetUrl, recipientData(email));
    const now = new Date();
    for (let i = 0; i < 5 && !qr; i++) {
      try {
        const doc = {
          userId: campaign.userId!,
          name: `${campaign.name} — ${email.to}`,
          code: newCode(),
          targetUrl: /^https?:\/\//i.test(target) ? target : `https://${target}`,
          active: true,
          fg: campaign.qr.fg,
          bg: campaign.qr.bg,
          campaignId: campaign._id,
          emailId: email._id,
          createdAt: now,
          updatedAt: now,
        };
        const { insertedId } = await qrcodes.insertOne(doc);
        qr = { _id: insertedId, code: doc.code };
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
      }
    }
    if (!qr) throw new Error("Could not allocate a QR code");
    await emails.updateOne({ _id: email._id }, { $set: { qrId: qr._id } });
  }
  return `${base}/q/${qr.code}`;
}

/** Everything needed to send one campaign email. */
export async function compose(email: EmailDoc, campaign: CampaignDoc): Promise<Omit<SendMailOptions, "from">> {
  const base = await publicBase(campaign.userId);
  const unsubUrl = `${base}/u/${await unsubToken(email._id)}`;
  const qrUrl = await personalQr(email, campaign, base);
  const attachments: NonNullable<SendMailOptions["attachments"]> = [];
  const extra: Record<string, string> = { unsubscribe_url: unsubUrl };
  if (qrUrl) {
    extra.qr_url = qrUrl;
    extra.__qr_img = `<img src="cid:qr@bulkmailer" width="200" height="200" alt="Your QR code" style="display:block;border:0">`;
    attachments.push({
      filename: "qr.png",
      cid: "qr@bulkmailer",
      content: await QRCode.toBuffer(qrUrl, { width: 400, margin: 2, errorCorrectionLevel: "M", color: { dark: `${campaign.qr!.fg}ff`, light: `${campaign.qr!.bg}ff` } }),
      contentType: "image/png",
    });
  }

  let html = renderedBody(email, campaign, extra);
  const track = campaign.track ?? { opens: false, clicks: false };

  // Rewrite links: tracked redirect (UTM added at click time) or, without tracking, UTM added inline.
  let index = 0;
  const tokens: string[] = [];
  const links = trackableLinks(html);
  if (track.clicks) for (let i = 0; i < links.length; i++) tokens.push(await clickToken(email._id, i));
  html = html.replace(LINK_RE, (all, pre: string, q: string, raw: string) => {
    const url = decodeEntities(raw.trim());
    if (!/^https?:\/\//i.test(url) || url === unsubUrl) return all;
    const i = index++;
    const href = track.clicks ? `${base}/c/${tokens[i]}` : withUtm(url, campaign.utm);
    return `${pre}${q}${escAttr(href)}${q}`;
  });

  // Unsubscribe link is mandatory for bulk mail: add a footer if the template doesn't place one itself.
  if (!/\{\{\s*unsubscribe_url\s*\}\}/i.test(campaign.body)) {
    const footer = `<p style="margin-top:24px;font-size:12px;color:#888;font-family:sans-serif">Don't want these emails? <a href="${escAttr(unsubUrl)}" style="color:#888">Unsubscribe</a></p>`;
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${footer}</body>`) : html + footer;
  }
  if (track.opens) {
    const pixel = `<img src="${base}/o/${await openToken(email._id)}.gif" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0">`;
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${pixel}</body>`) : html + pixel;
  }

  return {
    to: email.to,
    subject: subjectFor(email, campaign),
    html,
    replyTo: campaign.replyTo || undefined,
    attachments,
    headers: {
      // RFC 2369 + RFC 8058 one-click unsubscribe (required by Gmail / Yahoo for bulk senders).
      "List-Unsubscribe": `<${unsubUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "X-BulkMailer-Campaign": campaign._id.toHexString(),
    },
  };
}

/**
 * One message for a whole BCC batch. Nothing per-recipient is possible: placeholders render empty, there is no
 * open/click tracking (links still get UTM tags), and unsubscribing is by replying (mailto List-Unsubscribe).
 */
export function composeBcc(campaign: CampaignDoc, variant: number | null, sender: string): Omit<SendMailOptions, "from" | "to" | "envelope"> {
  const subjectTpl = campaign.ab && variant != null ? (campaign.ab.subjects[variant] ?? campaign.subject) : campaign.subject;
  const unsubMail = `mailto:${campaign.replyTo || sender}?subject=unsubscribe`;
  // Same text for everyone: blank out every recipient placeholder rather than leaving "{{name}}" in the email.
  const blank = Object.fromEntries(placeholders(subjectTpl, campaign.body).map((k) => [k, ""]));
  let html = render(campaign.body.replace(/\{\{\s*qr\s*\}\}/gi, ""), { ...blank, unsubscribe_url: unsubMail }, true);
  html = html.replace(LINK_RE, (all, pre: string, q: string, raw: string) => {
    const url = decodeEntities(raw.trim());
    return /^https?:\/\//i.test(url) ? `${pre}${q}${escAttr(withUtm(url, campaign.utm))}${q}` : all;
  });
  if (!/\{\{\s*unsubscribe_url\s*\}\}/i.test(campaign.body)) {
    const footer = `<p style="margin-top:24px;font-size:12px;color:#888;font-family:sans-serif">Don't want these emails? <a href="${escAttr(unsubMail)}" style="color:#888">Reply with “unsubscribe”</a></p>`;
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${footer}</body>`) : html + footer;
  }
  return {
    subject: render(subjectTpl, blank).replace(/\s+([,.!?;:])/g, "$1").replace(/\s{2,}/g, " ").trim(),
    html,
    replyTo: campaign.replyTo || undefined,
    headers: { "List-Unsubscribe": `<${unsubMail}>`, "X-BulkMailer-Campaign": campaign._id.toHexString() },
  };
}

/** Resolve a click token to the original destination (with UTM). */
export async function resolveClick(emailId: ObjectId, index: number): Promise<{ url: string; email: EmailDoc; campaign: CampaignDoc } | null> {
  const { emails, campaigns, qrcodes } = await cols();
  const email = await emails.findOne({ _id: emailId });
  if (!email) return null;
  const campaign = await campaigns.findOne({ _id: email.campaignId });
  if (!campaign) return null;
  const base = await publicBase(campaign.userId);
  const extra: Record<string, string> = { unsubscribe_url: `${base}/u/${await unsubToken(email._id)}` };
  if (campaign.qr && email.qrId) {
    const qr = await qrcodes.findOne({ _id: email.qrId }, { projection: { code: 1 } });
    if (qr) {
      extra.qr_url = `${base}/q/${qr.code}`;
      extra.__qr_img = `<img src="cid:qr@bulkmailer" width="200" height="200" alt="Your QR code" style="display:block;border:0">`;
    }
  }
  const url = trackableLinks(renderedBody(email, campaign, extra))[index];
  return url ? { url: withUtm(url, campaign.utm), email, campaign } : null;
}
