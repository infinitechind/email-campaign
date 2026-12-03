import { MongoClient, ObjectId, type Binary, type Collection, type Db, type WithId } from "mongodb";
import type { QrDesign } from "./qrDesign";

/* ------------------------------------------------------------------ Connection */

const URI = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/bulkemail";

/** Database name: MONGODB_DB, else the path in the URI, else "bulkemail". */
function dbName(): string {
  if (process.env.MONGODB_DB) return process.env.MONGODB_DB;
  try {
    const p = new URL(URI).pathname.replace(/^\//, "");
    if (p) return decodeURIComponent(p);
  } catch {
    /* fall through */
  }
  return "bulkemail";
}

type Conn = { client: MongoClient; ready: Promise<Db> };
const g = globalThis as unknown as { __bulkemailMongo?: Conn };

function connect(): Conn {
  const client = new MongoClient(URI, { serverSelectionTimeoutMS: 5000 });
  const ready = client.connect().then(async (c) => {
    const db = c.db(dbName());
    await ensureIndexes(db);
    return db;
  });
  // Don't cache a failed connection — retry on the next request. Close the failed client too: an abandoned
  // MongoClient keeps reconnecting in the background, and leaking one per retry exhausts the server's connections.
  ready.catch(() => {
    if (g.__bulkemailMongo?.ready === ready) g.__bulkemailMongo = undefined;
    void client.close().catch(() => {});
  });
  return { client, ready };
}

export async function getDb(): Promise<Db> {
  return (g.__bulkemailMongo ??= connect()).ready;
}

/* ------------------------------------------------------------------ Documents */

/**
 * NOTE on scoping: every document's `userId` field holds the owning WORKSPACE id. Each user's personal workspace
 * has the same id as the user, so data created before workspaces existed needed no migration.
 */
export type EmailStatus = "pending" | "sending" | "sent" | "failed" | "skipped";
export type Role = "owner" | "admin" | "editor" | "viewer";
export type PlanId = "free" | "pro" | "business" | "unlimited";

export type UserFields = {
  googleSub: string;
  email: string;
  name: string;
  picture: string | null;
  createdAt: Date;
  lastLoginAt: Date;
};

/** _id is the sha256 of the session cookie; the raw token is never stored. */
export type SessionDoc = { _id: string; userId: ObjectId; workspaceId?: ObjectId; expiresAt: Date; createdAt: Date };

/** One per user; _id is the user's id. */
export type SmtpDoc = {
  _id: ObjectId;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  fromName: string;
  fromEmail: string;
  delayMs: number;
  /** Emails per batch; the queue pauses for batchPauseSec after each batch. 0 = no batching. Missing = defaults. */
  batchSize?: number;
  batchPauseSec?: number;
  /** "individual" = one personalised email per recipient; "bcc" = one email per batch with the recipients in BCC. */
  batchMode?: BatchMode;
  updatedAt: Date;
};
export type BatchMode = "individual" | "bcc";

export const DEFAULT_BATCH_SIZE = 50;
export const DEFAULT_BATCH_PAUSE_SEC = 60;
/** Most providers cap recipients per message around 100 (Gmail: 100), so BCC batches are capped too. */
export const MAX_BCC_RECIPIENTS = 100;
/** SMTP settings from before login existed; claimed by the first user. */
export type LegacySmtpDoc = Omit<SmtpDoc, "_id"> & { _id: string };

export type TemplateFields = {
  userId: ObjectId | null; // null = created before login existed (claimed by the first user)
  name: string;
  subject: string;
  body: string;
  createdAt: Date;
  updatedAt: Date;
};

export type CampaignFields = {
  userId: ObjectId | null;
  templateId: ObjectId | null;
  name: string;
  subject: string; // snapshot of the template at send time
  body: string;
  replyTo: string | null;
  paused: boolean;
  createdAt: Date;
  createdBy?: ObjectId;
  /** Send later: emails stay held until this time (the worker releases them). */
  scheduledAt?: Date | null;
  timeZone?: string | null;
  released?: boolean; // held emails have been released (scheduled time reached, or sent immediately)
  track?: { opens: boolean; clicks: boolean };
  utm?: Utm | null;
  source?: { kind: "csv" | "list" | "api"; listId?: ObjectId | null; tag?: string | null; listName?: string | null };
  /** A/B test of subject lines: a sample gets each variant, the rest gets the winner. */
  ab?: {
    subjects: string[];
    testPercent: number;
    metric: "opens" | "clicks";
    waitMinutes: number;
    decideAt: Date | null; // set when the test emails have been released
    winner: number | null;
    decidedAt: Date | null;
  } | null;
  /** Personal QR code per recipient: {{qr}} / {{qr_url}} in the body. */
  qr?: { targetUrl: string; fg: string; bg: string } | null;
  skipped?: number; // recipients dropped at creation because they're on the do-not-email list
};

export type Utm = { source?: string; medium?: string; campaign?: string; term?: string; content?: string };

/** userId and paused are copied from the campaign so the queue can claim work with a single indexed query. */
export type EmailFields = {
  campaignId: ObjectId;
  userId: ObjectId | null;
  paused: boolean;
  to: string;
  data: Record<string, string>;
  status: EmailStatus;
  error: string | null;
  attempts: number;
  sentAt: Date | null;
  updatedAt: Date;
  variant?: number | null; // A/B subject index
  abTest?: boolean; // part of the A/B test sample (the remainder later gets the winner's variant)
  hold?: boolean; // A/B remainder waiting for the winner, or scheduled send waiting for its time
  skipReason?: string | null;
  bounce?: "hard" | "soft" | null;
  openedAt?: Date | null;
  clickedAt?: Date | null;
  opens?: number;
  clicks?: number;
  qrId?: ObjectId | null; // personal QR for this recipient
};

/* ---- workspaces, team, billing ---- */

export type WorkspaceFields = {
  name: string;
  ownerId: ObjectId;
  plan: PlanId;
  billing?: { customerId?: string | null; subscriptionId?: string | null; status?: string | null; periodEnd?: Date | null } | null;
  /** Custom domain for short links (go.brand.com/q/…), verified by a DNS TXT record. */
  shortDomain?: { host: string; token: string; verified: boolean; verifiedAt: Date | null } | null;
  /** Secret path segment for the inbound bounce/complaint webhook (/api/hooks/events/<token>). */
  inboundToken?: string | null;
  createdAt: Date;
};
export type MemberFields = { workspaceId: ObjectId; userId: ObjectId; role: Role; createdAt: Date };
/** _id = sha256(invite token). */
export type InviteDoc = { _id: string; workspaceId: ObjectId; email: string; role: Role; invitedBy: ObjectId; createdAt: Date; expiresAt: Date };
export type AuditFields = { workspaceId: ObjectId; userId: ObjectId | null; action: string; target?: string | null; meta?: Record<string, unknown>; at: Date };
/** Monthly sent-email counter, _id = `${workspaceId}:${YYYY-MM}`. */
export type UsageDoc = { _id: string; workspaceId: ObjectId; month: string; sent: number };

/* ---- audience & compliance ---- */

export type SuppressionReason = "unsubscribed" | "bounced" | "complained" | "manual";
export type SuppressionFields = { workspaceId: ObjectId; email: string; reason: SuppressionReason; source?: string | null; at: Date };
export type ContactFields = {
  workspaceId: ObjectId;
  email: string; // lower-case
  fields: Record<string, string>;
  tags: string[];
  lists: ObjectId[];
  createdAt: Date;
  updatedAt: Date;
};
export type ListFields = { workspaceId: ObjectId; name: string; createdAt: Date };

/* ---- engagement ---- */

export type EmailEventFields = {
  workspaceId: ObjectId;
  campaignId: ObjectId;
  emailId: ObjectId;
  type: "open" | "click";
  url?: string | null;
  at: Date;
  device: string;
  os: string;
  browser: string;
  country: string;
  region: string;
  city: string;
  lat: number | null;
  lon: number | null;
  bot: boolean;
};

/* ---- developers ---- */

/** _id = sha256(key). */
export type ApiKeyDoc = { _id: string; workspaceId: ObjectId; userId: ObjectId; name: string; prefix: string; createdAt: Date; lastUsedAt: Date | null };
export type WebhookFields = {
  workspaceId: ObjectId;
  url: string;
  secret: string;
  events: string[];
  active: boolean;
  createdAt: Date;
  lastStatus?: number | null;
  lastError?: string | null;
  lastAt?: Date | null;
};

/** A dynamic QR code: the image encodes /q/<code>, which redirects to targetUrl (editable later). */
export type QrFields = {
  userId: ObjectId;
  name: string;
  code: string; // short public slug, unique
  targetUrl: string;
  active: boolean;
  fg: string; // #rrggbb (mirrors design.fg; kept for older documents)
  bg: string; // #rrggbb or "transparent"
  design?: Partial<QrDesign>; // shapes, eye style, margin, size… (defaults fill the gaps)
  logo?: Binary | null; // centre image, normalised to PNG by the browser; never sent in list responses
  logoVersion?: number | null; // changes whenever the logo does, so its URL can be cached forever
  /** What scanning does. "url" (default) redirects; others serve a page / file or redirect to a scheme. */
  type?: QrType;
  content?: Record<string, unknown> | null; // type-specific payload (vCard fields, app store links, page links…)
  utm?: Utm | null;
  group?: string | null; // bulk-created codes share a group
  /** Personal QR codes created for email recipients are hidden from the QR list. */
  campaignId?: ObjectId | null;
  emailId?: ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
};

export type QrType = "url" | "vcard" | "wifi" | "phone" | "sms" | "whatsapp" | "email" | "app" | "page" | "text";

/** One scan of a QR code. No raw IP is stored — only a salted hash used to count unique visitors. */
export type QrScanFields = {
  qrId: ObjectId;
  userId: ObjectId;
  at: Date;
  visitor: string;
  device: string; // Mobile | Tablet | Desktop | Bot
  os: string;
  browser: string;
  country: string; // ISO code from a proxy header or GeoIP, or "Unknown"
  region?: string; // state / province name, or "Unknown" (absent on scans recorded before region tracking)
  city?: string;
  lat?: number | null; // approximate city / region centre, for the map
  lon?: number | null;
  language: string;
  referrer: string;
  bot: boolean;
};

export type UserDoc = WithId<UserFields>;
export type TemplateDoc = WithId<TemplateFields>;
export type CampaignDoc = WithId<CampaignFields>;
export type EmailDoc = WithId<EmailFields>;
export type WorkspaceDoc = WithId<WorkspaceFields>;
export type MemberDoc = WithId<MemberFields>;
export type ContactDoc = WithId<ContactFields>;
export type ListDoc = WithId<ListFields>;
export type WebhookDoc = WithId<WebhookFields>;
export type QrDoc = WithId<QrFields>;
export type QrScanDoc = WithId<QrScanFields>;

type MetaDoc = { _id: string; userId?: ObjectId; at?: Date; value?: string };

export async function cols() {
  const db = await getDb();
  return {
    users: db.collection<UserFields>("users"),
    sessions: db.collection<SessionDoc>("sessions"),
    smtp: db.collection<SmtpDoc>("smtp"),
    smtpLegacy: db.collection<LegacySmtpDoc>("smtp_legacy"),
    templates: db.collection<TemplateFields>("templates"),
    campaigns: db.collection<CampaignFields>("campaigns"),
    emails: db.collection<EmailFields>("emails"),
    meta: db.collection<MetaDoc>("meta"),
    qrcodes: db.collection<QrFields>("qrcodes"),
    qrScans: db.collection<QrScanFields>("qr_scans"),
    workspaces: db.collection<WorkspaceFields>("workspaces"),
    members: db.collection<MemberFields>("members"),
    invites: db.collection<InviteDoc>("invites"),
    audit: db.collection<AuditFields>("audit"),
    usage: db.collection<UsageDoc>("usage"),
    suppressions: db.collection<SuppressionFields>("suppressions"),
    contacts: db.collection<ContactFields>("contacts"),
    lists: db.collection<ListFields>("lists"),
    events: db.collection<EmailEventFields>("email_events"),
    apiKeys: db.collection<ApiKeyDoc>("api_keys"),
    webhooks: db.collection<WebhookFields>("webhooks"),
  };
}

async function ensureIndexes(db: Db) {
  const c = <T extends object>(n: string) => db.collection<T>(n) as Collection<T>;
  await Promise.all([
    c<UserDoc>("users").createIndex({ googleSub: 1 }, { unique: true }),
    c<SessionDoc>("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }), // TTL cleanup
    c<SessionDoc>("sessions").createIndex({ userId: 1 }),
    c<TemplateDoc>("templates").createIndex({ userId: 1, updatedAt: -1 }),
    c<CampaignDoc>("campaigns").createIndex({ userId: 1, _id: -1 }),
    c<EmailDoc>("emails").createIndex({ status: 1, paused: 1, userId: 1, _id: 1 }), // queue claim
    c<EmailDoc>("emails").createIndex({ campaignId: 1, status: 1 }), // per-campaign counts
    c<EmailDoc>("emails").createIndex({ campaignId: 1, _id: 1 }), // per-campaign listing
    c<QrDoc>("qrcodes").createIndex({ code: 1 }, { unique: true }), // public redirect lookup
    c<QrDoc>("qrcodes").createIndex({ userId: 1, _id: -1 }),
    c<QrScanDoc>("qr_scans").createIndex({ qrId: 1, at: -1 }), // analytics by time range
    c<QrScanDoc>("qr_scans").createIndex({ userId: 1, at: -1 }), // per-user totals
    c<MemberDoc>("members").createIndex({ workspaceId: 1, userId: 1 }, { unique: true }),
    c<MemberDoc>("members").createIndex({ userId: 1 }),
    c<InviteDoc>("invites").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c<InviteDoc>("invites").createIndex({ workspaceId: 1 }),
    c<AuditFields>("audit").createIndex({ workspaceId: 1, at: -1 }),
    c<SuppressionFields>("suppressions").createIndex({ workspaceId: 1, email: 1 }, { unique: true }),
    c<ContactFields>("contacts").createIndex({ workspaceId: 1, email: 1 }, { unique: true }),
    c<ContactFields>("contacts").createIndex({ workspaceId: 1, lists: 1 }),
    c<ContactFields>("contacts").createIndex({ workspaceId: 1, tags: 1 }),
    c<ListFields>("lists").createIndex({ workspaceId: 1, name: 1 }, { unique: true }),
    c<EmailEventFields>("email_events").createIndex({ campaignId: 1, type: 1, at: -1 }),
    c<EmailEventFields>("email_events").createIndex({ emailId: 1 }),
    c<ApiKeyDoc>("api_keys").createIndex({ workspaceId: 1 }),
    c<WebhookFields>("webhooks").createIndex({ workspaceId: 1 }),
    c<EmailDoc>("emails").createIndex({ campaignId: 1, hold: 1 }),
    c<CampaignDoc>("campaigns").createIndex({ scheduledAt: 1 }, { sparse: true }),
    c<CampaignDoc>("campaigns").createIndex({ "ab.decideAt": 1 }, { sparse: true }),
  ]);
}

/* ------------------------------------------------------------------ Helpers */

/** Parse a route id; null if it isn't a valid ObjectId. */
export function oid(id: string): ObjectId | null {
  return ObjectId.isValid(id) && /^[0-9a-f]{24}$/i.test(id) ? new ObjectId(id) : null;
}

export async function getSmtp(userId: ObjectId): Promise<SmtpDoc | null> {
  return (await cols()).smtp.findOne({ _id: userId });
}

/**
 * Give data created before login existed (userId null) to the first user who ever signs in.
 * The meta upsert makes this happen exactly once, even with concurrent first logins.
 */
export async function claimLegacyDataIfFirst(userId: ObjectId) {
  const { meta, templates, campaigns, emails, smtp, smtpLegacy } = await cols();
  const r = await meta.updateOne({ _id: "legacyClaim" }, { $setOnInsert: { userId, at: new Date() } }, { upsert: true });
  if (!r.upsertedCount) return;
  await templates.updateMany({ userId: null }, { $set: { userId } });
  await campaigns.updateMany({ userId: null }, { $set: { userId } });
  await emails.updateMany({ userId: null }, { $set: { userId } });
  const legacy = await smtpLegacy.findOne({});
  if (legacy) {
    const { _id: _legacyId, ...rest } = legacy;
    void _legacyId;
    await smtp.updateOne({ _id: userId }, { $setOnInsert: rest }, { upsert: true });
    await smtpLegacy.deleteMany({});
  }
}

/* ------------------------------------------------------------------ API shapes (unchanged field names for the UI) */

export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export const templateOut = (t: TemplateDoc) => ({
  id: t._id.toHexString(),
  name: t.name,
  subject: t.subject,
  body: t.body,
  created_at: iso(t.createdAt),
  updated_at: iso(t.updatedAt),
});

export const smtpOut = (s: SmtpDoc) => ({
  host: s.host,
  port: s.port,
  secure: s.secure ? 1 : 0,
  username: s.username,
  password: "", // never send the stored password to the browser
  has_password: !!s.password,
  from_name: s.fromName,
  from_email: s.fromEmail,
  delay_ms: s.delayMs,
  batch_size: s.batchSize ?? DEFAULT_BATCH_SIZE,
  batch_pause_sec: s.batchPauseSec ?? DEFAULT_BATCH_PAUSE_SEC,
  batch_mode: s.batchMode ?? "individual",
  updated_at: iso(s.updatedAt),
});

export const emailOut = (e: EmailDoc) => ({
  id: e._id.toHexString(),
  to_email: e.to,
  status: e.status,
  error: e.error,
  attempts: e.attempts,
  sent_at: iso(e.sentAt),
  updated_at: iso(e.updatedAt),
  held: !!e.hold,
  variant: e.variant ?? null,
  skip_reason: e.skipReason ?? null,
  bounce: e.bounce ?? null,
  opened_at: iso(e.openedAt ?? null),
  clicked_at: iso(e.clickedAt ?? null),
  opens: e.opens ?? 0,
  clicks: e.clicks ?? 0,
});

export { render } from "./render";
export { ObjectId };
