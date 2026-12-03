import nodemailer, { type Transporter } from "nodemailer";
import { ObjectId } from "mongodb";
import { cols, DEFAULT_BATCH_PAUSE_SEC, DEFAULT_BATCH_SIZE, MAX_BCC_RECIPIENTS, type CampaignDoc, type EmailDoc, type SmtpDoc } from "./db";
import { compose, composeBcc } from "./mailer";
import { countSent, overLimitWorkspaces } from "./plans";
import { suppress } from "./suppress";
import { emit } from "./webhooks";

type WorkerState = {
  running: boolean;
  wake?: () => void;
  transporters: Map<string, { key: string; t: Transporter }>;
  lastTick: number;
  /** Per-workspace batch progress: emails sent in the current batch, and when its pause (if any) ends. */
  batches: Map<string, { count: number; pauseUntil: number }>;
};

const g = globalThis as unknown as { __bulkemailWorker?: WorkerState };
const state: WorkerState = g.__bulkemailWorker ?? (g.__bulkemailWorker = { running: false, transporters: new Map(), lastTick: 0, batches: new Map() });
state.transporters ??= new Map();
state.batches ??= new Map();

/** Workspaces currently pausing between batches (their emails are skipped until the pause ends). */
function pausedWorkspaces(now = Date.now()): ObjectId[] {
  const out: ObjectId[] = [];
  for (const [id, b] of state.batches) if (b.pauseUntil > now) out.push(new ObjectId(id));
  return out;
}

/** Count `n` send attempts; after `batchSize` of them the workspace pauses for `batchPauseSec`. */
function countBatch(cfg: SmtpDoc, n = 1) {
  const size = cfg.batchSize ?? DEFAULT_BATCH_SIZE;
  if (size <= 0) return;
  const id = cfg._id.toHexString();
  const b = state.batches.get(id) ?? { count: 0, pauseUntil: 0 };
  b.count += n;
  if (b.count >= size) {
    const pauseSec = cfg.batchPauseSec ?? DEFAULT_BATCH_PAUSE_SEC;
    b.count = 0;
    b.pauseUntil = Date.now() + pauseSec * 1000;
    if (pauseSec > 0) console.log(`[bulkemail] workspace ${id}: batch of ${size} sent, pausing ${pauseSec}s`);
  }
  state.batches.set(id, b);
}

/** Where a workspace is in its current batch: emails sent so far, and how long its batch pause still lasts. */
export function batchStatus(workspaceId: ObjectId, now = Date.now()): { inBatch: number; resumeInMs: number } {
  const b = state.batches.get(workspaceId.toHexString());
  if (!b) return { inBatch: 0, resumeInMs: 0 };
  return { inBatch: b.count, resumeInMs: Math.max(0, b.pauseUntil - now) };
}

/** Batch pause ending soonest, so the idle loop wakes up in time to resume. */
function nextResumeIn(now = Date.now()): number | null {
  let min: number | null = null;
  for (const b of state.batches.values()) if (b.pauseUntil > now) min = Math.min(min ?? Infinity, b.pauseUntil - now);
  return min;
}

export function makeTransport(cfg: SmtpDoc): Transporter {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: !!cfg.secure,
    auth: cfg.username ? { user: cfg.username, pass: cfg.password } : undefined,
  });
}

/** RFC 5322 "From" header value for the configured sender. */
export function fromHeader(cfg: SmtpDoc): string {
  return cfg.fromName ? `"${cfg.fromName.replace(/"/g, "")}" <${cfg.fromEmail}>` : cfg.fromEmail;
}

/** One pooled-ish transporter per workspace, rebuilt when its SMTP settings change. */
function transportFor(cfg: SmtpDoc): Transporter {
  const id = cfg._id.toHexString();
  const key = JSON.stringify([cfg.host, cfg.port, cfg.secure, cfg.username, cfg.password]);
  const hit = state.transporters.get(id);
  if (hit && hit.key === key) return hit.t;
  hit?.t.close();
  const t = makeTransport(cfg);
  state.transporters.set(id, { key, t });
  return t;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    state.wake = () => {
      clearTimeout(t);
      resolve();
    };
  });

type Job = { email: EmailDoc; campaign: CampaignDoc; cfg: SmtpDoc };

/** BCC mode sends a batch as one message; campaigns with personal QR codes always need one email per recipient. */
const sendsAsBcc = (job: Job) => job.cfg.batchMode === "bcc" && !job.campaign.qr;
const bccGroupSize = (cfg: SmtpDoc) => Math.min(MAX_BCC_RECIPIENTS, (cfg.batchSize ?? DEFAULT_BATCH_SIZE) || DEFAULT_BATCH_SIZE);

/** Claim more pending emails of the same campaign (and A/B subject) to fill a BCC batch. */
async function claimGroup(job: Job): Promise<EmailDoc[]> {
  const { emails, suppressions } = await cols();
  const group = [job.email];
  const max = bccGroupSize(job.cfg);
  while (group.length < max) {
    const email = await emails.findOneAndUpdate(
      { campaignId: job.campaign._id, status: "pending", paused: false, variant: job.email.variant ?? null },
      { $set: { status: "sending", updatedAt: new Date() }, $inc: { attempts: 1 } },
      { sort: { _id: 1 }, returnDocument: "after" },
    );
    if (!email) break;
    const sup = await suppressions.findOne({ workspaceId: email.userId!, email: email.to.toLowerCase() });
    if (sup) {
      await emails.updateOne({ _id: email._id }, { $set: { status: "skipped", skipReason: sup.reason, updatedAt: new Date() } });
      continue;
    }
    group.push(email);
  }
  return group;
}

/**
 * Atomically claim the oldest pending email whose campaign isn't paused/held, whose workspace has SMTP settings
 * and hasn't used up its monthly plan. findOneAndUpdate makes the claim race-free across processes.
 */
async function claimNext(): Promise<Job | null> {
  const { smtp, emails, campaigns, suppressions } = await cols();
  const owners = await smtp.distinct("_id");
  if (owners.length === 0) return null;
  const blocked = [...(await overLimitWorkspaces()), ...pausedWorkspaces()];

  for (;;) {
    const email = await emails.findOneAndUpdate(
      { status: "pending", paused: false, userId: { $in: owners, $nin: blocked } },
      { $set: { status: "sending", updatedAt: new Date() }, $inc: { attempts: 1 } },
      { sort: { _id: 1 }, returnDocument: "after" },
    );
    if (!email) return null;

    const [campaign, cfg] = await Promise.all([campaigns.findOne({ _id: email.campaignId }), smtp.findOne({ _id: email.userId! })]);
    if (!campaign || !cfg) {
      await emails.updateOne({ _id: email._id }, { $set: { status: "failed", error: "Campaign or SMTP settings no longer exist", updatedAt: new Date() } });
      continue;
    }
    // The address may have unsubscribed / bounced after the campaign was created.
    const sup = await suppressions.findOne({ workspaceId: email.userId!, email: email.to.toLowerCase() });
    if (sup) {
      await emails.updateOne({ _id: email._id }, { $set: { status: "skipped", skipReason: sup.reason, updatedAt: new Date() } });
      continue;
    }
    return { email, campaign, cfg };
  }
}

type SendResult = { ok: true } | { ok: false; error: string; permanent: boolean };

type SmtpError = Error & { responseCode?: number; code?: string; recipient?: string; rejectedErrors?: SmtpError[] };

function failure(err: unknown): SendResult {
  const e = err as SmtpError;
  // 5xx from the receiving server = permanent ("hard bounce"); 4xx / network errors are temporary.
  const permanent = typeof e.responseCode === "number" && e.responseCode >= 500 && e.responseCode < 600 && e.code !== "EAUTH";
  return { ok: false, error: e.message ?? String(err), permanent };
}

async function send({ email, campaign, cfg }: Job): Promise<SendResult> {
  try {
    const msg = await compose(email, campaign);
    await transportFor(cfg).sendMail({ from: fromHeader(cfg), ...msg });
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

/**
 * Send one message to the whole group. Recipients are only in the SMTP envelope (never in a header), so nobody sees
 * the other addresses. Returns a result per email: the server can accept some recipients and reject others.
 */
async function sendBcc(job: Job, group: EmailDoc[]): Promise<SendResult[]> {
  const key = (a: string) => a.trim().toLowerCase();
  let rejected = new Map<string, SendResult>();
  try {
    const msg = composeBcc(job.campaign, job.email.variant ?? null, job.cfg.fromEmail);
    const info = await transportFor(job.cfg).sendMail({
      ...msg,
      from: fromHeader(job.cfg),
      to: fromHeader(job.cfg),
      envelope: { from: job.cfg.fromEmail, to: group.map((e) => e.to) },
    });
    for (const e of (info as { rejectedErrors?: SmtpError[] }).rejectedErrors ?? []) if (e.recipient) rejected.set(key(e.recipient), failure(e));
    for (const a of info.rejected ?? []) {
      const addr = key(typeof a === "string" ? a : (a as { address: string }).address);
      if (!rejected.has(addr)) rejected.set(addr, { ok: false, error: "Recipient rejected by the SMTP server", permanent: true });
    }
  } catch (err) {
    // Every recipient refused → per-recipient errors; anything else (connection, auth, DATA rejected) fails them all.
    const all = failure(err);
    const per = (err as SmtpError).rejectedErrors ?? [];
    rejected = new Map(group.map((e) => [key(e.to), all]));
    for (const e of per) if (e.recipient) rejected.set(key(e.recipient), failure(e));
  }
  return group.map((e) => rejected.get(key(e.to)) ?? { ok: true });
}

async function record(job: Job, result: SendResult) {
  await recordOne(job.email, job.campaign, result);
  await maybeCompleted(job.campaign);
}

async function recordOne(email: EmailDoc, campaign: CampaignDoc, result: SendResult) {
  const { emails } = await cols();
  const now = new Date();
  const ws = email.userId!;
  const ref = { emailId: email._id.toHexString(), campaignId: campaign._id.toHexString(), to: email.to };
  if (result.ok) {
    await emails.updateOne({ _id: email._id }, { $set: { status: "sent", error: null, bounce: null, sentAt: now, updatedAt: now } });
    await countSent(ws);
    emit(ws, "email.sent", ref);
  } else {
    await emails.updateOne(
      { _id: email._id },
      { $set: { status: "failed", error: result.error, bounce: result.permanent ? "hard" : "soft", updatedAt: now } },
    );
    if (result.permanent) {
      await suppress(ws, email.to, "bounced", "smtp");
      emit(ws, "email.bounced", { ...ref, error: result.error, type: "hard" });
    } else emit(ws, "email.failed", { ...ref, error: result.error });
  }
}

async function maybeCompleted(c: CampaignDoc) {
  const { emails } = await cols();
  if (await emails.findOne({ campaignId: c._id, status: { $in: ["pending", "sending"] } }, { projection: { _id: 1 } })) return;
  const [sent, failed] = await Promise.all([
    emails.countDocuments({ campaignId: c._id, status: "sent" }),
    emails.countDocuments({ campaignId: c._id, status: "failed" }),
  ]);
  emit(c.userId!, "campaign.completed", { campaignId: c._id.toHexString(), name: c.name, sent, failed });
}

/* ------------------------------------------------------------------ Scheduling & A/B */

/** Release scheduled campaigns that are due, and pick A/B winners whose test window is over. */
export async function tick() {
  const { campaigns, emails } = await cols();
  const now = new Date();

  // 1. Scheduled sends: release the held emails (only the A/B test sample if the campaign has a test).
  const due = await campaigns.find({ scheduledAt: { $lte: now }, released: { $ne: true } }).toArray();
  for (const c of due) {
    const claimed = await campaigns.updateOne({ _id: c._id, released: { $ne: true } }, { $set: { released: true } });
    if (!claimed.modifiedCount) continue;
    await releaseCampaign(c);
  }

  // 2. A/B tests whose window has elapsed.
  const deciding = await campaigns.find({ "ab.decideAt": { $lte: now }, "ab.winner": null }).toArray();
  for (const c of deciding) {
    const winner = await pickWinner(c);
    const set = await campaigns.updateOne({ _id: c._id, "ab.winner": null }, { $set: { "ab.winner": winner, "ab.decidedAt": now } });
    if (!set.modifiedCount) continue;
    await emails.updateMany({ campaignId: c._id, hold: true }, { $set: { hold: false, variant: winner, paused: !!c.paused, updatedAt: now } });
  }
}

/** Make a campaign's emails sendable: everything, or (A/B) just the test sample and start the test clock. */
export async function releaseCampaign(c: CampaignDoc) {
  const { campaigns, emails } = await cols();
  const now = new Date();
  if (c.ab) {
    await emails.updateMany({ campaignId: c._id, hold: true, variant: { $ne: null } }, { $set: { hold: false, paused: !!c.paused, updatedAt: now } });
    await campaigns.updateOne({ _id: c._id }, { $set: { "ab.decideAt": new Date(now.getTime() + c.ab.waitMinutes * 60_000) } });
  } else {
    await emails.updateMany({ campaignId: c._id, hold: true }, { $set: { hold: false, paused: !!c.paused, updatedAt: now } });
  }
}

/** Variant with the best unique open (or click) rate among sent test emails; ties go to the first. */
export async function pickWinner(c: CampaignDoc): Promise<number> {
  const { emails } = await cols();
  const field = c.ab!.metric === "clicks" ? "$clickedAt" : "$openedAt";
  const rows = await emails
    .aggregate<{ _id: number; sent: number; hit: number }>([
      { $match: { campaignId: c._id, abTest: true, status: "sent" } },
      { $group: { _id: "$variant", sent: { $sum: 1 }, hit: { $sum: { $cond: [{ $ifNull: [field, false] }, 1, 0] } } } },
    ])
    .toArray();
  let best = 0;
  let bestRate = -1;
  for (const r of rows.sort((a, b) => a._id - b._id)) {
    const rate = r.sent ? r.hit / r.sent : 0;
    if (rate > bestRate) [best, bestRate] = [r._id, rate];
  }
  return best;
}

/* ------------------------------------------------------------------ Loop */

async function loop() {
  const { emails } = await cols();
  // A crash/restart mid-send leaves emails in 'sending'; put them back in the queue.
  // (Assumes a single app process owns the queue; with several, use a lease timestamp instead.)
  await emails.updateMany({ status: "sending" }, { $set: { status: "pending", updatedAt: new Date() } });

  while (true) {
    if (Date.now() - state.lastTick > 10_000) {
      state.lastTick = Date.now();
      await tick().catch((err) => console.error("[bulkemail] scheduler tick failed", err));
    }
    let job: Job | null;
    try {
      job = await claimNext();
    } catch (err) {
      console.error("[bulkemail] queue: database error, retrying in 5s", err);
      await sleep(5000);
      continue;
    }
    if (!job) {
      // Nothing sendable right now. Workspaces that aren't mid-pause have finished their queue: start their
      // next run with a fresh batch. Then sleep until new work (kick()) or the earliest batch pause ends.
      const now = Date.now();
      for (const [id, b] of state.batches) if (b.pauseUntil <= now) state.batches.delete(id);
      await sleep(Math.min(5000, nextResumeIn(now) ?? 5000));
      continue;
    }

    if (sendsAsBcc(job)) {
      let group: EmailDoc[] = [job.email];
      try {
        group = await claimGroup(job);
        const results = await sendBcc(job, group);
        countBatch(job.cfg, group.length);
        for (let i = 0; i < group.length; i++) await recordOne(group[i], job.campaign, results[i]);
        await maybeCompleted(job.campaign);
      } catch (e) {
        // Claimed emails are left in 'sending' and get re-queued on the next restart.
        console.error(`[bulkemail] queue: BCC batch of ${group.length} failed to record`, e);
      }
    } else {
      const result = await send(job);
      countBatch(job.cfg);
      await record(job, result).catch((e) => console.error("[bulkemail] queue: could not record result for", job.email._id.toHexString(), e));
    }

    // Throttle between emails (one-by-one sending).
    await new Promise((r) => setTimeout(r, Math.max(0, job.cfg.delayMs)));
  }
}

/** Start the background worker once per server process. */
export function startWorker() {
  if (state.running) return;
  state.running = true;
  loop().catch((err) => {
    console.error("[bulkemail] worker stopped; it restarts on the next queue activity", err);
    state.running = false;
  });
}

/** Start the worker if needed and wake it up if idle. */
export function kick() {
  startWorker();
  state.lastTick = 0; // run the scheduler on the next iteration too
  state.wake?.();
}

export type { ObjectId };
