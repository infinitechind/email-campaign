import { cols, type ObjectId } from "@/lib/db";
import { suppress } from "@/lib/suppress";
import { emit } from "@/lib/webhooks";

type Ev = { email: string; kind: "bounce" | "complaint" | "unsubscribe" };

/**
 * Inbound bounce / complaint events from your email provider. Point the provider's webhook at
 * /api/hooks/events/<workspace token>. Understands Amazon SES (via SNS), SendGrid, Mailgun, Postmark,
 * and a generic {"email": "...", "type": "bounce" | "complaint" | "unsubscribe"} (or an array of them).
 */
export async function POST(req: Request, ctx: RouteContext<"/api/hooks/events/[token]">) {
  const { token } = await ctx.params;
  const ws = /^[A-Za-z0-9_-]{24,}$/.test(token) ? await (await cols()).workspaces.findOne({ inboundToken: token }, { projection: { _id: 1 } }) : null;
  if (!ws) return Response.json({ error: "Unknown webhook" }, { status: 404 });

  const raw = await req.text();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    body = Object.fromEntries(new URLSearchParams(raw)); // Mailgun legacy form posts
  }

  // Amazon SNS subscription handshake: confirm only genuine AWS URLs.
  const sns = body as { Type?: string; SubscribeURL?: string; Message?: string };
  if (sns?.Type === "SubscriptionConfirmation" && sns.SubscribeURL) {
    try {
      const u = new URL(sns.SubscribeURL);
      if (u.protocol === "https:" && /^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(u.hostname)) await fetch(u, { signal: AbortSignal.timeout(10_000) });
    } catch {
      /* ignore */
    }
    return Response.json({ ok: true });
  }

  const events = parse(body);
  for (const e of events) await apply(ws._id, e);
  return Response.json({ ok: true, processed: events.length });
}

async function apply(workspaceId: ObjectId, e: Ev) {
  const reason = e.kind === "bounce" ? "bounced" : e.kind === "complaint" ? "complained" : "unsubscribed";
  await suppress(workspaceId, e.email, reason, "provider");
  const { emails } = await cols();
  const last = await emails.findOne({ userId: workspaceId, to: { $regex: `^${e.email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" }, status: "sent" }, { sort: { sentAt: -1 } });
  if (last && e.kind === "bounce") await emails.updateOne({ _id: last._id }, { $set: { status: "failed", bounce: "hard", error: "Bounced (reported by provider)", updatedAt: new Date() } });
  emit(workspaceId, e.kind === "bounce" ? "email.bounced" : e.kind === "complaint" ? "email.complained" : "email.unsubscribed", {
    to: e.email,
    source: "provider",
    ...(last && { emailId: last._id.toHexString(), campaignId: last.campaignId.toHexString() }),
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const add = (out: Ev[], email: unknown, kind: Ev["kind"] | null) => {
  if (kind && typeof email === "string") {
    const m = /<([^>]+)>/.exec(email);
    const addr = (m ? m[1] : email).trim().toLowerCase();
    if (EMAIL_RE.test(addr)) out.push({ email: addr, kind });
  }
};

function parse(body: unknown): Ev[] {
  const out: Ev[] = [];
  const items = Array.isArray(body) ? body : [body];
  for (const it of items as Record<string, unknown>[]) {
    if (!it || typeof it !== "object") continue;
    // Amazon SES via SNS: Message is a JSON string.
    if (it.Type === "Notification" && typeof it.Message === "string") {
      try {
        out.push(...parse(JSON.parse(it.Message)));
      } catch {
        /* ignore */
      }
      continue;
    }
    const ses = it as { notificationType?: string; eventType?: string; bounce?: { bounceType?: string; bouncedRecipients?: { emailAddress: string }[] }; complaint?: { complainedRecipients?: { emailAddress: string }[] } };
    const sesType = ses.notificationType ?? ses.eventType;
    if (sesType === "Bounce" && ses.bounce) {
      if (ses.bounce.bounceType === "Permanent") for (const r of ses.bounce.bouncedRecipients ?? []) add(out, r.emailAddress, "bounce");
      continue;
    }
    if (sesType === "Complaint" && ses.complaint) {
      for (const r of ses.complaint.complainedRecipients ?? []) add(out, r.emailAddress, "complaint");
      continue;
    }
    // SendGrid: [{ event, email }]
    if (typeof it.event === "string" && typeof it.email === "string") {
      const k = { bounce: "bounce", dropped: it.reason && /bounc/i.test(String(it.reason)) ? "bounce" : null, spamreport: "complaint", unsubscribe: "unsubscribe", group_unsubscribe: "unsubscribe" }[it.event] as Ev["kind"] | null | undefined;
      add(out, it.email, k ?? null);
      continue;
    }
    // Mailgun: { "event-data": { event, severity, recipient } }
    const mg = it["event-data"] as { event?: string; severity?: string; recipient?: string } | undefined;
    if (mg?.event) {
      const k = mg.event === "failed" && mg.severity === "permanent" ? "bounce" : mg.event === "complained" ? "complaint" : mg.event === "unsubscribed" ? "unsubscribe" : null;
      add(out, mg.recipient, k);
      continue;
    }
    // Postmark: { RecordType, Email, Type }
    if (typeof it.RecordType === "string") {
      const k = it.RecordType === "Bounce" && it.Type === "HardBounce" ? "bounce" : it.RecordType === "SpamComplaint" ? "complaint" : null;
      add(out, it.Email, k);
      continue;
    }
    // Generic
    if (typeof it.email === "string" && typeof it.type === "string") {
      const k = ({ bounce: "bounce", bounced: "bounce", complaint: "complaint", spam: "complaint", unsubscribe: "unsubscribe" } as Record<string, Ev["kind"]>)[it.type.toLowerCase()];
      add(out, it.email, k ?? null);
    }
  }
  return out;
}
