import { requireUser } from "@/lib/auth";
import { parseRecipientsCsv, EMAIL_RE } from "@/lib/contacts";
import { cols, iso, oid, type CampaignFields, type EmailFields, type ObjectId, type Utm } from "@/lib/db";
import { billingEnabled, requireFeature, sentThisMonth, workspacePlan } from "@/lib/plans";
import { kick, releaseCampaign } from "@/lib/queue";
import { suppressedAmong } from "@/lib/suppress";
import { audit } from "@/lib/workspace";

const INSERT_BATCH = 1000;
const HEX = /^#[0-9a-f]{6}$/i;

/** Accepts `a@b.com` or a comma-separated list of addresses. */
const validReplyTo = (v: string) => v.split(",").every((a) => EMAIL_RE.test(a.trim()));

type Counts = { _id: ObjectId; total: number; sent: number; failed: number; pending: number; skipped: number; opened: number; clicked: number; held: number };
const countIf = (cond: unknown) => ({ $sum: { $cond: [cond, 1, 0] } });

export async function GET() {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const { campaigns, emails } = await cols();
  const list = await campaigns.find({ userId: user.ws }, { projection: { body: 0 } }).sort({ _id: -1 }).toArray();
  const counts = await emails
    .aggregate<Counts>([
      { $match: { campaignId: { $in: list.map((c) => c._id) } } },
      {
        $group: {
          _id: "$campaignId",
          total: { $sum: 1 },
          sent: countIf({ $eq: ["$status", "sent"] }),
          failed: countIf({ $eq: ["$status", "failed"] }),
          skipped: countIf({ $eq: ["$status", "skipped"] }),
          pending: countIf({ $in: ["$status", ["pending", "sending"]] }),
          held: countIf({ $eq: ["$hold", true] }),
          opened: countIf({ $ifNull: ["$openedAt", false] }),
          clicked: countIf({ $ifNull: ["$clickedAt", false] }),
        },
      },
    ])
    .toArray();
  const byId = new Map(counts.map((c) => [c._id.toHexString(), c]));

  return Response.json(
    list.map((c) => {
      const n = byId.get(c._id.toHexString());
      return {
        id: c._id.toHexString(),
        name: c.name,
        subject: c.subject,
        reply_to: c.replyTo,
        paused: c.paused ? 1 : 0,
        created_at: iso(c.createdAt),
        scheduled_at: iso(c.scheduledAt ?? null),
        released: c.released !== false,
        track: c.track ?? { opens: false, clicks: false },
        ab: c.ab ? { subjects: c.ab.subjects, metric: c.ab.metric, testPercent: c.ab.testPercent, decideAt: iso(c.ab.decideAt), winner: c.ab.winner } : null,
        source: c.source ?? { kind: "csv" },
        has_qr: !!c.qr,
        total: n?.total ?? 0,
        sent: n?.sent ?? 0,
        failed: n?.failed ?? 0,
        pending: n?.pending ?? 0,
        held: n?.held ?? 0,
        skipped: (n?.skipped ?? 0) + (c.skipped ?? 0),
        opened: n?.opened ?? 0,
        clicked: n?.clicked ?? 0,
      };
    }),
  );
}

type Input = {
  templateId?: string;
  subject?: string;
  body?: string;
  name?: string;
  replyTo?: string;
  listId?: string;
  tag?: string;
  recipients?: Record<string, string>[];
  scheduledAt?: string;
  timeZone?: string;
  trackOpens?: boolean;
  trackClicks?: boolean;
  utm?: Utm;
  ab?: { subjects?: string[]; testPercent?: number; metric?: string; waitMinutes?: number } | null;
  qr?: { targetUrl?: string; fg?: string; bg?: string } | null;
};

const bool = (v: unknown, dflt: boolean) => (v === undefined || v === null || v === "" ? dflt : v === true || v === "true" || v === "1" || v === "on");
const jsonField = <T,>(v: FormDataEntryValue | null): T | undefined => {
  if (typeof v !== "string" || !v.trim()) return undefined;
  try {
    return JSON.parse(v) as T;
  } catch {
    return undefined;
  }
};

/**
 * Create a campaign.
 *  - multipart/form-data (the app): file (CSV), templateId, name, replyTo, listId|tag, scheduledAt, timeZone,
 *    trackOpens, trackClicks, utm (JSON), ab (JSON), qr (JSON)
 *  - application/json (API): same fields, plus `recipients: [{ email, ...fields }]` and/or `subject` + `body` instead of a template.
 */
export async function POST(req: Request) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;

  let input: Input;
  let file: File | null = null;
  if ((req.headers.get("content-type") ?? "").includes("application/json")) {
    input = (await req.json().catch(() => ({}))) as Input;
  } else {
    const form = await req.formData();
    const f = form.get("file");
    file = f instanceof File ? f : null;
    const s = (k: string) => (typeof form.get(k) === "string" ? String(form.get(k)) : undefined);
    input = {
      templateId: s("templateId"),
      name: s("name"),
      replyTo: s("replyTo"),
      listId: s("listId"),
      tag: s("tag"),
      scheduledAt: s("scheduledAt"),
      timeZone: s("timeZone"),
      trackOpens: bool(s("trackOpens"), true),
      trackClicks: bool(s("trackClicks"), true),
      utm: jsonField<Utm>(form.get("utm")),
      ab: jsonField<Input["ab"]>(form.get("ab")),
      qr: jsonField<Input["qr"]>(form.get("qr")),
    };
  }
  const bad = (error: string, status = 400) => Response.json({ error }, { status });

  const replyTo = String(input.replyTo ?? "").trim();
  if (replyTo && !validReplyTo(replyTo)) return bad("Reply-To must be a valid email address");

  const { templates, campaigns, emails, contacts, lists } = await cols();

  // Content: a saved template, or subject + body (API).
  let subject: string, body: string, templateId: ObjectId | null = null, tplName = "Campaign";
  const tid = oid(String(input.templateId ?? ""));
  if (tid) {
    const tpl = await templates.findOne({ _id: tid, userId: user.ws });
    if (!tpl) return bad("Template not found");
    [subject, body, templateId, tplName] = [tpl.subject, tpl.body, tpl._id, tpl.name];
  } else if (input.subject?.trim() && input.body?.trim()) {
    [subject, body] = [input.subject.trim().slice(0, 500), input.body];
  } else return bad("Select a template (or pass subject and body)");

  // Recipients: CSV upload, a saved list / tag, or a JSON array.
  let rows: Record<string, string>[] = [];
  let emailKey = "email";
  let invalid: string[] = [];
  let source: CampaignFields["source"];
  if (file) {
    const parsed = parseRecipientsCsv(await file.text());
    if ("error" in parsed) return bad(parsed.error);
    ({ rows, emailKey, invalid } = parsed);
    source = { kind: "csv" };
  } else if (input.listId || input.tag) {
    const listId = oid(String(input.listId ?? ""));
    const list = listId ? await lists.findOne({ _id: listId, workspaceId: user.ws }) : null;
    if (input.listId && !list) return bad("List not found", 404);
    const tag = String(input.tag ?? "").trim().toLowerCase() || null;
    const found = await contacts.find({ workspaceId: user.ws, ...(list && { lists: list._id }), ...(tag && { tags: tag }) }).toArray();
    rows = found.map((c) => ({ ...c.fields, email: c.email }));
    source = { kind: "list", listId: list?._id ?? null, tag, listName: list?.name ?? null };
  } else if (Array.isArray(input.recipients)) {
    const seen = new Set<string>();
    for (const r of input.recipients.slice(0, 100_000)) {
      const email = String(r?.email ?? "").trim();
      if (!EMAIL_RE.test(email)) {
        if (email) invalid.push(email);
        continue;
      }
      if (seen.has(email.toLowerCase())) continue;
      seen.add(email.toLowerCase());
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(r)) if (v != null) clean[k] = String(v);
      rows.push({ ...clean, email });
    }
    source = { kind: "api" };
  } else return bad("Add recipients: upload a CSV, pick a list, or pass recipients");

  // Never email the do-not-email list.
  const sup = await suppressedAmong(user.ws, rows.map((r) => r[emailKey]));
  const valid = rows.filter((r) => !sup.has(r[emailKey].toLowerCase()));
  const skipped = rows.length - valid.length;
  if (valid.length === 0) return bad(skipped ? "Every recipient is on the do-not-email list" : "No valid email addresses found");

  // Schedule.
  let scheduledAt: Date | null = null;
  if (input.scheduledAt) {
    const d = new Date(input.scheduledAt);
    if (Number.isNaN(d.getTime())) return bad("Invalid schedule time");
    if (d.getTime() > Date.now() + 30_000) {
      if (d.getTime() > Date.now() + 366 * 864e5) return bad("Schedule within the next year");
      scheduledAt = d;
    }
  }

  // UTM tags.
  let utm: Utm | null = null;
  if (input.utm && typeof input.utm === "object") {
    const u: Utm = {};
    for (const k of ["source", "medium", "campaign", "term", "content"] as const) {
      const v = String(input.utm[k] ?? "").trim().slice(0, 100);
      if (v) u[k] = v;
    }
    utm = Object.keys(u).length ? u : null;
  }

  const track = { opens: bool(input.trackOpens, true), clicks: bool(input.trackClicks, true) };

  // A/B test of subject lines.
  let ab: CampaignFields["ab"] = null;
  if (input.ab?.subjects?.filter((s) => String(s).trim()).length) {
    const denied = await requireFeature(user.ws, "abTesting");
    if (denied) return denied;
    const subjects = input.ab.subjects.map((s) => String(s).trim().slice(0, 500)).filter(Boolean).slice(0, 4);
    if (subjects.length < 2) return bad("An A/B test needs at least two subject lines");
    const metric = input.ab.metric === "clicks" ? "clicks" : "opens";
    if (metric === "opens" && !track.opens) return bad("Turn on open tracking to pick a winner by opens");
    if (metric === "clicks" && !track.clicks) return bad("Turn on click tracking to pick a winner by clicks");
    const testPercent = Math.min(50, Math.max(10, Math.round(Number(input.ab.testPercent) || 20)));
    const waitMinutes = Math.min(4320, Math.max(15, Math.round(Number(input.ab.waitMinutes) || 120)));
    if (Math.floor((valid.length * testPercent) / 100) < subjects.length * 5) return bad("Too few recipients for an A/B test — each variant needs at least 5");
    ab = { subjects, testPercent, metric, waitMinutes, decideAt: null, winner: null, decidedAt: null };
  }

  // Personal QR codes.
  let qr: CampaignFields["qr"] = null;
  const usesQr = /\{\{\s*qr(_url)?\s*\}\}/i.test(body);
  if (input.qr?.targetUrl?.trim()) {
    qr = { targetUrl: input.qr.targetUrl.trim().slice(0, 2000), fg: HEX.test(input.qr.fg ?? "") ? input.qr.fg! : "#000000", bg: HEX.test(input.qr.bg ?? "") ? input.qr.bg! : "#ffffff" };
  } else if (usesQr) return bad("The template uses {{qr}} — set the QR destination URL for each recipient");

  // Plan check (a warning; the queue enforces the monthly limit).
  let limitWarning: string | null = null;
  if (billingEnabled()) {
    const plan = await workspacePlan(user.ws);
    const used = await sentThisMonth(user.ws);
    if (used + valid.length > plan.emailsPerMonth)
      limitWarning = `This campaign exceeds your ${plan.name} plan (${plan.emailsPerMonth.toLocaleString()} emails / month, ${used.toLocaleString()} used). Sending pauses at the limit until next month or an upgrade.`;
  }

  // Snapshot subject/body so later template edits don't change an in-flight campaign.
  const now = new Date();
  const doc: CampaignFields = {
    userId: user.ws,
    templateId,
    name: String(input.name ?? "").trim().slice(0, 200) || `${tplName} – ${now.toLocaleString()}`,
    subject,
    body,
    replyTo: replyTo || null,
    paused: false,
    createdAt: now,
    createdBy: user._id,
    scheduledAt,
    timeZone: input.timeZone ? String(input.timeZone).slice(0, 64) : null,
    released: false,
    track,
    utm,
    source,
    ab,
    qr,
    skipped,
  };
  const { insertedId: campaignId } = await campaigns.insertOne(doc);

  // A/B: shuffle, give the test sample a variant each, keep the rest for the winner.
  const order = valid.map((_, i) => i);
  if (ab) for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const sample = ab ? Math.floor((valid.length * ab.testPercent) / 100) : 0;

  // Insert everything held so the queue can't start on a half-written campaign, then release.
  // Standalone MongoDB has no multi-document transactions, so clean up by hand on failure.
  try {
    for (let i = 0; i < order.length; i += INSERT_BATCH) {
      const docs: EmailFields[] = order.slice(i, i + INSERT_BATCH).map((idx, k) => {
        const pos = i + k;
        const row = valid[idx];
        return {
          campaignId,
          userId: user.ws,
          paused: true,
          hold: true,
          to: row[emailKey],
          data: row,
          status: "pending",
          error: null,
          attempts: 0,
          sentAt: null,
          updatedAt: now,
          variant: ab ? (pos < sample ? pos % ab.subjects.length : null) : null,
          abTest: !!ab && pos < sample,
          opens: 0,
          clicks: 0,
        };
      });
      await emails.insertMany(docs, { ordered: false });
    }
    if (!scheduledAt) {
      await campaigns.updateOne({ _id: campaignId }, { $set: { released: true } });
      await releaseCampaign({ _id: campaignId, ...doc });
    }
  } catch (err) {
    await emails.deleteMany({ campaignId }).catch(() => {});
    await campaigns.deleteOne({ _id: campaignId }).catch(() => {});
    throw err;
  }

  await audit(user.ws, user._id, scheduledAt ? "campaign.scheduled" : "campaign.sent", doc.name, { recipients: valid.length, skipped });
  kick();
  return Response.json({ id: campaignId.toHexString(), queued: valid.length, skipped, invalid, scheduledAt: iso(scheduledAt), limitWarning, abSample: sample || null });
}
