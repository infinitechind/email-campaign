"use client";

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { api, Badge, Button, Card, EmptyState, Icon, inputCls, json, PageHeader, useUi, type IconName, type Tone } from "./common";
import { BarChart, Breakdown } from "./QrPanel";
import { can, useWorkspace } from "./workspace";

const ScanMap = lazy(() => import("./ScanMap"));

type CampaignSummary = {
  id: string;
  name: string;
  subject: string;
  reply_to: string | null;
  paused: number;
  created_at: string;
  total: number;
  sent: number | null;
  failed: number | null;
  pending: number | null;
  scheduled_at: string | null;
  released: boolean;
  track: { opens: boolean; clicks: boolean };
  ab: { subjects: string[]; metric: string; testPercent: number; decideAt: string | null; winner: number | null } | null;
  source: { kind: string; listName?: string | null; tag?: string | null };
  has_qr: boolean;
  held: number;
  skipped: number;
  opened: number;
  clicked: number;
};
type EmailRow = {
  id: string;
  to_email: string;
  status: "pending" | "sending" | "sent" | "failed" | "skipped";
  error: string | null;
  attempts: number;
  sent_at: string | null;
  held: boolean;
  variant: number | null;
  skip_reason: string | null;
  bounce: "hard" | "soft" | null;
  opened_at: string | null;
  clicked_at: string | null;
};
type Filter = "all" | EmailRow["status"];
type QueueState = { batch_size: number; batch_pause_sec: number; batch_mode: "individual" | "bcc"; in_batch: number; resume_in_ms: number };

const STATUS_TONE: Record<EmailRow["status"], Tone> = { pending: "zinc", sending: "indigo", sent: "green", failed: "red", skipped: "amber" };

/** Released, not paused by the user, and still has emails to send. */
const isSending = (c: CampaignSummary) => c.released && !c.paused && (c.pending ?? 0) - c.held > 0;

function campaignState(c: CampaignSummary, batchPaused = false): { label: string; tone: Tone } {
  if (!c.released) return { label: "Scheduled", tone: "indigo" };
  if (c.ab && c.ab.winner == null && c.held > 0) return { label: "A/B testing", tone: "indigo" };
  if (batchPaused && isSending(c)) return { label: "Batch pause", tone: "amber" };
  if ((c.pending ?? 0) > 0) return c.paused ? { label: "Paused", tone: "amber" } : { label: "Sending", tone: "indigo" };
  if ((c.failed ?? 0) > 0) return { label: "Needs attention", tone: "red" };
  return { label: "Completed", tone: "green" };
}

const fmtCountdown = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const fmtDate = (s: string) => new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function CampaignsPanel({ initialId, onNew }: { initialId: string | null; onNew: () => void }) {
  const { toast, confirm } = useUi();
  const ws = useWorkspace();
  const [campaigns, setCampaigns] = useState<CampaignSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(initialId);
  const [emails, setEmails] = useState<EmailRow[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [queue, setQueue] = useState<(QueueState & { resumeAt: number }) | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    const [list, q] = await Promise.all([api<CampaignSummary[]>("/api/campaigns"), api<QueueState>("/api/queue").catch(() => null)]);
    const at = Date.now();
    setNow(at);
    setQueue(q && { ...q, resumeAt: at + q.resume_in_ms });
    setCampaigns(list);
    const id = selected && list.some((c) => c.id === selected) ? selected : (list[0]?.id ?? null);
    if (id !== selected) setSelected(id);
    if (id) {
      const d = await api<{ emails: EmailRow[] }>(`/api/campaigns/${id}`).catch(() => ({ emails: [] }));
      setEmails(d.emails);
    } else setEmails([]);
  }, [selected]);

  // Poll so progress updates live while the queue works.
  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const t = setInterval(refresh, 2000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [refresh]);

  const current = campaigns?.find((c) => c.id === selected);
  const batchPaused = !!queue && queue.resumeAt > now;

  // Tick once a second during a batch pause so the countdown moves between polls.
  useEffect(() => {
    if (!batchPaused) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [batchPaused]);

  async function retryOne(e: EmailRow) {
    await api(`/api/emails/${e.id}/retry`, { method: "POST" });
    toast("info", "Re-queued", e.to_email);
    refresh();
  }
  async function retryAll() {
    if (!current) return;
    const ok = await confirm({
      title: `Retry ${current.failed} failed email${current.failed === 1 ? "" : "s"}?`,
      body: "They'll go back to the end of the queue and be sent again.",
      confirmLabel: "Retry all",
    });
    if (!ok) return;
    const r = await api<{ requeued: number }>(`/api/campaigns/${current.id}/retry`, { method: "POST" });
    toast("info", `${r.requeued} email(s) re-queued`);
    refresh();
  }
  async function sendNow() {
    if (!current) return;
    const ok = await confirm({ title: "Send now?", body: `${current.name} was scheduled for ${current.scheduled_at ? fmtDate(current.scheduled_at) : "later"}. Start sending immediately?`, confirmLabel: "Send now" });
    if (!ok) return;
    try {
      await api(`/api/campaigns/${current.id}/action`, json("POST", { action: "send_now" }));
      toast("ok", "Sending started");
      refresh();
    } catch (e) {
      toast("err", "Could not send", (e as Error).message);
    }
  }
  async function togglePause() {
    if (!current) return;
    await api(`/api/campaigns/${current.id}/pause`, json("POST", { paused: !current.paused }));
    toast("info", current.paused ? "Campaign resumed" : "Campaign paused");
    refresh();
  }
  async function remove() {
    if (!current) return;
    const ok = await confirm({
      title: "Delete campaign?",
      body: (
        <>
          <b>{current.name}</b> and its {current.total.toLocaleString()} queued/sent records will be removed. Emails already sent can&apos;t be recalled.
        </>
      ),
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    await api(`/api/campaigns/${current.id}`, { method: "DELETE" });
    toast("ok", "Campaign deleted");
    setSelected(null);
  }

  const counts = {
    all: emails.length,
    pending: emails.filter((e) => e.status === "pending").length,
    sending: emails.filter((e) => e.status === "sending").length,
    sent: emails.filter((e) => e.status === "sent").length,
    failed: emails.filter((e) => e.status === "failed").length,
    skipped: emails.filter((e) => e.status === "skipped").length,
  };
  const editor = can(ws, "editor");
  const shown = emails.filter((e) => (filter === "all" || e.status === filter) && e.to_email.toLowerCase().includes(query.toLowerCase()));

  if (campaigns && campaigns.length === 0) {
    return (
      <>
        <PageHeader title="Campaigns" description="Track delivery, pause sending and retry failures." />
        <Card>
          <EmptyState icon="send" title="No campaigns yet">
            <p>Start a campaign to see its queue and delivery status here.</p>
            <Button icon="plus" className="mt-4" onClick={onNew}>
              New campaign
            </Button>
          </EmptyState>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Campaigns"
        description="Track delivery, pause sending and retry failures."
        actions={
          <Button icon="plus" onClick={onNew}>
            New campaign
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
        <div className="space-y-2 self-start lg:max-h-[calc(100vh-12rem)] lg:overflow-auto lg:pr-1">
          {campaigns?.map((c) => {
            const st = campaignState(c, batchPaused);
            const active = c.id === selected;
            return (
              <button
                key={c.id}
                onClick={() => {
                  setSelected(c.id);
                  setFilter("all");
                  setQuery("");
                }}
                className={`w-full rounded-2xl border bg-white p-4 text-left shadow-sm transition dark:bg-zinc-950 ${
                  active ? "border-indigo-500 ring-4 ring-indigo-500/10" : "border-zinc-200/80 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="truncate text-sm font-medium">{c.name}</span>
                  <Badge tone={st.tone} dot>
                    {st.label}
                  </Badge>
                </div>
                <ProgressBar c={c} className="mt-3 h-1.5" />
                <div className="mt-2 flex justify-between text-xs text-zinc-500">
                  <span>
                    {(c.sent ?? 0).toLocaleString()}/{c.total.toLocaleString()} sent
                  </span>
                  {(c.failed ?? 0) > 0 && <span className="text-rose-600">{c.failed} failed</span>}
                </div>
              </button>
            );
          })}
        </div>

        {current && (
          <div className="min-w-0 space-y-6">
            <Card
              title={
                <span className="flex items-center gap-2">
                  {current.name}
                  <Badge tone={campaignState(current, batchPaused).tone} dot>
                    {campaignState(current, batchPaused).label}
                  </Badge>
                </span>
              }
              description={
                <span className="flex flex-wrap gap-x-3 gap-y-1">
                  <span>“{current.subject}”</span>
                  <span className="inline-flex items-center gap-1">
                    <Icon name="retry" className="h-3.5 w-3.5 -scale-x-100" />
                    Reply-To: {current.reply_to || <span className="italic">sender address</span>}
                  </span>
                  <span>Created {fmtDate(current.created_at)}</span>
                  {current.scheduled_at && !current.released && (
                    <span className="inline-flex items-center gap-1 font-medium text-indigo-600 dark:text-indigo-400">
                      <Icon name="clock" className="h-3.5 w-3.5" /> Sends {fmtDate(current.scheduled_at)}
                    </span>
                  )}
                  {current.source.kind === "list" && <span>List: {current.source.listName ?? `tag “${current.source.tag}”`}</span>}
                </span>
              }
              actions={
                <>
                  {!current.released && editor && (
                    <Button icon="send" onClick={sendNow}>
                      Send now
                    </Button>
                  )}
                  {(current.pending ?? 0) > 0 && current.released && editor && (
                    <Button variant="secondary" icon={current.paused ? "play" : "pause"} onClick={togglePause}>
                      {current.paused ? "Resume" : "Pause"}
                    </Button>
                  )}
                  <ReportMenu campaignId={current.id} total={current.total} sent={current.sent ?? 0} failed={current.failed ?? 0} />
                  {(current.failed ?? 0) > 0 && (
                    <Button icon="retry" onClick={retryAll}>
                      Retry failed ({current.failed})
                    </Button>
                  )}
                  <Button variant="ghost" icon="trash" onClick={remove} aria-label="Delete campaign" className="text-rose-600 dark:text-rose-400" />
                </>
              }
            >
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                <StatCard label="Recipients" value={current.total} icon="user" />
                <StatCard label="Sent" value={current.sent ?? 0} icon="check" tone="text-emerald-600 bg-emerald-50 dark:bg-emerald-500/10" />
                <StatCard label={`Opened${rate(current.opened, current.sent)}`} value={current.opened} icon="eye" tone="text-indigo-600 bg-indigo-50 dark:bg-indigo-500/10" />
                <StatCard label={`Clicked${rate(current.clicked, current.sent)}`} value={current.clicked} icon="link" tone="text-indigo-600 bg-indigo-50 dark:bg-indigo-500/10" />
                <StatCard label="Failed" value={current.failed ?? 0} icon="alert" tone="text-rose-600 bg-rose-50 dark:bg-rose-500/10" />
                <StatCard label={current.held ? "Waiting" : "In queue"} value={(current.pending ?? 0)} icon="clock" tone="text-zinc-600 bg-zinc-100 dark:bg-zinc-800" />
              </div>
              {current.skipped > 0 && (
                <p className="mt-3 text-xs text-zinc-500">{current.skipped.toLocaleString()} recipient{current.skipped === 1 ? " was" : "s were"} skipped because they unsubscribed, bounced or are on the do-not-email list.</p>
              )}
              <div className="mt-5">
                <div className="mb-1.5 flex justify-between text-xs text-zinc-500">
                  <span>Progress</span>
                  <span className="tabular-nums">
                    {current.total ? Math.round((((current.sent ?? 0) + (current.failed ?? 0)) / current.total) * 100) : 0}% processed
                  </span>
                </div>
                <ProgressBar c={current} className="h-2.5" animated={(current.pending ?? 0) > 0 && !current.paused && !batchPaused} />
              </div>
              {queue && queue.batch_size > 0 && isSending(current) && (
                <BatchStatus queue={queue} paused={batchPaused} remainingMs={queue.resumeAt - now} />
              )}
            </Card>

            <CampaignAnalytics key={current.id} c={current} editor={editor} onChanged={refresh} />

            <Card padded={false}>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 p-3 dark:border-zinc-800">
                <div className="flex flex-wrap gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900">
                  {(["all", "pending", "sending", "sent", "failed", "skipped"] as Filter[]).filter((f) => f !== "skipped" || counts.skipped > 0).map((f) => (
                    <button
                      key={f}
                      onClick={() => setFilter(f)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize transition ${
                        filter === f ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-white" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                      }`}
                    >
                      {f} <span className="ml-0.5 text-zinc-400 tabular-nums">{counts[f]}</span>
                    </button>
                  ))}
                </div>
                <div className="relative w-full sm:w-64">
                  <Icon name="search" className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                  <input className={`${inputCls} pl-9`} placeholder="Search recipients" value={query} onChange={(e) => setQuery(e.target.value)} />
                </div>
              </div>

              <div className="max-h-[55vh] overflow-auto">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-white/95 text-xs text-zinc-500 backdrop-blur dark:bg-zinc-950/95">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Recipient</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="hidden px-4 py-2.5 font-medium md:table-cell">Attempts</th>
                      <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Details</th>
                      <th className="px-4 py-2.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                    {shown.map((e) => (
                      <tr key={e.id} className="group hover:bg-zinc-50/70 dark:hover:bg-zinc-900/50">
                        <td className="max-w-[240px] truncate px-4 py-2.5 font-medium">{e.to_email}</td>
                        <td className="px-4 py-2.5">
                          <Badge tone={STATUS_TONE[e.status]} dot>
                            {e.status === "sending" ? "sending…" : e.status}
                          </Badge>
                        </td>
                        <td className="hidden px-4 py-2.5 text-zinc-500 tabular-nums md:table-cell">{e.attempts}</td>
                        <td className="hidden max-w-xs px-4 py-2.5 text-xs sm:table-cell">
                          {e.status === "skipped" ? (
                            <span className="text-amber-600">On do-not-email list ({e.skip_reason})</span>
                          ) : e.held && e.status === "pending" ? (
                            <span className="text-zinc-500">{current.released ? "Waiting for A/B winner" : "Scheduled"}</span>
                          ) : e.status === "failed" && e.error ? (
                            <button
                              onClick={() => setExpanded(expanded === e.id ? null : e.id)}
                              className={`text-left text-rose-600 dark:text-rose-400 ${expanded === e.id ? "break-words" : "line-clamp-1"}`}
                              title="Click to expand"
                            >
                              {e.error}
                            </button>
                          ) : e.sent_at ? (
                            <span className="flex flex-wrap items-center gap-1.5 text-zinc-500">
                              {fmtDate(e.sent_at)}
                              {e.variant != null && current.ab && <Badge tone="zinc">{String.fromCharCode(65 + e.variant)}</Badge>}
                              {e.opened_at && <Badge tone="indigo">opened</Badge>}
                              {e.clicked_at && <Badge tone="green">clicked</Badge>}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {e.status === "failed" && e.bounce !== "hard" && editor && (
                            <Button variant="secondary" icon="retry" className="px-2.5 py-1 text-xs" onClick={() => retryOne(e)}>
                              Retry
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {shown.length === 0 && (
                  <EmptyState icon={filter === "failed" ? "check" : "mail"} title={filter === "failed" ? "No failures" : "Nothing here"}>
                    {query ? "Try a different search." : filter === "failed" ? "Every email was delivered successfully." : undefined}
                  </EmptyState>
                )}
              </div>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}

function ReportMenu({ campaignId, total, sent, failed }: { campaignId: string; total: number; sent: number; failed: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const base = `/api/campaigns/${campaignId}/report`;
  const items = [
    { label: "All recipients", hint: "Full delivery report", count: total, href: base },
    { label: "Sent only", hint: "Successfully delivered", count: sent, href: `${base}?status=sent` },
    { label: "Failed only", hint: "Includes error details", count: failed, href: `${base}?status=failed` },
  ];

  return (
    <div ref={ref} className="relative">
      <Button variant="secondary" icon="download" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        Report
        <Icon name="chevronDown" className={`h-3.5 w-3.5 transition ${open ? "rotate-180" : ""}`} />
      </Button>
      {open && (
        <div
          role="menu"
          className="animate-pop-in absolute left-0 z-20 mt-2 w-72 overflow-hidden rounded-xl border border-zinc-200 bg-white p-1 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
        >
          <p className="px-3 pt-2 pb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">Download CSV</p>
          {items.map((it) =>
            it.count > 0 ? (
              <a
                key={it.label}
                role="menuitem"
                href={it.href}
                download
                onClick={() => setOpen(false)}
                className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <Icon name="download" className="h-4 w-4 text-zinc-400" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{it.label}</span>
                  <span className="block truncate text-xs text-zinc-500">{it.hint}</span>
                </span>
                <span className="text-xs text-zinc-400 tabular-nums">{it.count.toLocaleString()}</span>
              </a>
            ) : (
              <div key={it.label} className="flex cursor-not-allowed items-center gap-3 rounded-lg px-3 py-2 text-sm opacity-40">
                <Icon name="download" className="h-4 w-4" />
                <span className="flex-1 font-medium">{it.label}</span>
                <span className="text-xs tabular-nums">0</span>
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}

function BatchStatus({ queue, paused, remainingMs }: { queue: QueueState; paused: boolean; remainingMs: number }) {
  const size = queue.batch_size;
  if (paused) {
    const total = queue.batch_pause_sec * 1000;
    const elapsed = total > 0 ? Math.min(1, Math.max(0, 1 - remainingMs / total)) : 1;
    return (
      <div className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium">
            <Icon name="clock" className="h-4 w-4" />
            {queue.batch_mode === "bcc" ? `BCC email to up to ${size.toLocaleString()} recipients sent.` : `Batch of ${size.toLocaleString()} sent.`} Pausing before the next batch.
          </span>
          <span className="font-semibold tabular-nums">Next batch in {fmtCountdown(remainingMs)}</span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-amber-200/70 dark:bg-amber-900/60">
          <div className="h-full rounded-full bg-amber-500 transition-[width] duration-1000 ease-linear" style={{ width: `${elapsed * 100}%` }} />
        </div>
      </div>
    );
  }
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-50 px-4 py-3 text-sm text-zinc-600 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-400 dark:ring-zinc-800">
      <span className="flex items-center gap-2">
        <Icon name="send" className="h-4 w-4" />
        {queue.batch_mode === "bcc"
          ? `Sending one BCC email per ${size.toLocaleString()} recipients, with a ${queue.batch_pause_sec.toLocaleString()}s pause between batches`
          : `Sending in batches of ${size.toLocaleString()}, with a ${queue.batch_pause_sec.toLocaleString()}s pause between batches`}
      </span>
      <span className="font-medium tabular-nums">
        {queue.in_batch.toLocaleString()} / {size.toLocaleString()} in this batch
      </span>
    </div>
  );
}

function ProgressBar({ c, className = "", animated }: { c: CampaignSummary; className?: string; animated?: boolean }) {
  const pct = (n: number | null) => (c.total ? ((n ?? 0) / c.total) * 100 : 0);
  return (
    <div className={`flex overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800 ${className}`}>
      <div className={`bg-emerald-500 transition-all duration-500 ${animated ? "animate-pulse" : ""}`} style={{ width: `${pct(c.sent)}%` }} />
      <div className="bg-rose-500 transition-all duration-500" style={{ width: `${pct(c.failed)}%` }} />
    </div>
  );
}

function StatCard({ label, value, icon, tone = "text-zinc-600 bg-zinc-100 dark:bg-zinc-900" }: { label: string; value: number; icon: IconName; tone?: string }) {
  return (
    <div className="rounded-xl border border-zinc-100 p-3.5 dark:border-zinc-800">
      <div className="flex items-center justify-between">
        <p className="text-xs text-zinc-500">{label}</p>
        <span className={`rounded-lg p-1.5 ${tone}`}>
          <Icon name={icon} className="h-3.5 w-3.5" />
        </span>
      </div>
      <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{value.toLocaleString()}</p>
    </div>
  );
}

const rate = (n: number, of: number | null) => (of ? ` · ${Math.round((n / of) * 100)}%` : "");

type Analytics = {
  sent: number;
  opened: number;
  clicked: number;
  bounced: number;
  bots: number;
  tracking: { opens: boolean; clicks: boolean };
  timeline: { t: string; type: string; n: number }[];
  links: { url: string; clicks: number; unique: number }[];
  device: { key: string; count: number }[];
  os: { key: string; count: number }[];
  browser: { key: string; count: number }[];
  map: import("./ScanMap").MapData;
  ab: { subjects: string[]; metric: string; winner: number | null; decideAt: string | null; variants: { subject: string; sent: number; opened: number; clicked: number }[] } | null;
  qr: { generated: number; scanned: number; scans: number } | null;
};
const TZ = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";

/** Engagement: A/B results, opens/clicks over time, top links, devices, map, personal QR scans. Polls every 5s. */
function CampaignAnalytics({ c, editor, onChanged }: { c: CampaignSummary; editor: boolean; onChanged: () => void }) {
  const { toast, confirm } = useUi();
  const [a, setA] = useState<Analytics | null>(null);
  const load = useCallback(() => api<Analytics>(`/api/campaigns/${c.id}/analytics?tz=${encodeURIComponent(TZ)}`).then(setA, () => {}), [c.id]);
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(() => document.visibilityState === "visible" && load(), 5000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);
  if (!a) return null;
  const tracking = a.tracking.opens || a.tracking.clicks;
  if (!tracking && !a.ab && !a.qr) return null;

  async function pick(variant?: number) {
    const ok = await confirm({
      title: variant == null ? "Pick the winner now?" : `Send variant ${String.fromCharCode(65 + variant)} to everyone else?`,
      body: "The remaining recipients get the winning subject line right away instead of waiting for the test to finish.",
      confirmLabel: "Send winner",
    });
    if (!ok) return;
    try {
      const r = await api<{ winner: number }>(`/api/campaigns/${c.id}/action`, json("POST", { action: "pick_winner", ...(variant != null && { variant }) }));
      toast("ok", `Variant ${String.fromCharCode(65 + r.winner)} wins`, "Sending it to the remaining recipients.");
      onChanged();
      load();
    } catch (e) {
      toast("err", "Could not pick a winner", (e as Error).message);
    }
  }

  // Hourly timeline → daily if it spans more than 3 days.
  const byKey = new Map<string, { opens: number; clicks: number }>();
  const days = new Set(a.timeline.map((t) => t.t.slice(0, 10))).size > 3;
  for (const t of a.timeline) {
    const k = days ? t.t.slice(0, 10) : t.t;
    const v = byKey.get(k) ?? { opens: 0, clicks: 0 };
    if (t.type === "open") v.opens += t.n;
    else v.clicks += t.n;
    byKey.set(k, v);
  }
  const series = [...byKey.entries()].sort(([x], [y]) => x.localeCompare(y));
  const label = (k: string) => (days ? new Date(`${k}T12:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : new Date(k).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric" }));

  return (
    <>
      {a.ab && (
        <Card
          title="A/B test"
          description={
            a.ab.winner != null
              ? `Winner: variant ${String.fromCharCode(65 + a.ab.winner)} — sent to everyone else`
              : a.ab.decideAt
                ? `Winner by ${a.ab.metric === "clicks" ? "click" : "open"} rate, picked automatically ${new Date(a.ab.decideAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`
                : "The test starts when the campaign is sent"
          }
          actions={a.ab.winner == null && a.ab.decideAt && editor ? <Button variant="secondary" icon="bolt" onClick={() => void pick()}>Pick winner now</Button> : undefined}
        >
          <div className="space-y-3">
            {a.ab.variants.map((v, i) => {
              const r = v.sent ? (a.ab!.metric === "clicks" ? v.clicked : v.opened) / v.sent : 0;
              const best = Math.max(...a.ab!.variants.map((x) => (x.sent ? (a.ab!.metric === "clicks" ? x.clicked : x.opened) / x.sent : 0)));
              return (
                <div key={i} className={`rounded-xl border p-3 ${a.ab!.winner === i ? "border-emerald-400 bg-emerald-50/50 dark:bg-emerald-500/5" : "border-zinc-200 dark:border-zinc-800"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 text-sm">
                      <span className="mr-2 inline-grid h-6 w-6 place-items-center rounded-md bg-zinc-100 text-xs font-semibold dark:bg-zinc-800">{String.fromCharCode(65 + i)}</span>
                      <span className="font-medium">{v.subject}</span>
                      {a.ab!.winner === i && <Badge tone="green">Winner</Badge>}
                    </p>
                    {a.ab!.winner == null && a.ab!.decideAt && editor && (
                      <Button variant="ghost" className="text-xs" onClick={() => void pick(i)}>
                        Send this one
                      </Button>
                    )}
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-xs text-zinc-500">
                    <div className="h-2 flex-1 rounded-full bg-zinc-100 dark:bg-zinc-800">
                      <div className={`h-full rounded-full ${r === best && r > 0 ? "bg-emerald-500" : "bg-indigo-500"}`} style={{ width: `${Math.round(r * 100)}%` }} />
                    </div>
                    <span className="w-56 text-right tabular-nums">
                      {v.sent} sent · {v.opened} opened · {v.clicked} clicked · <b className="text-zinc-700 dark:text-zinc-200">{Math.round(r * 100)}%</b>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {tracking && (
        <Card title="Engagement" description={`${a.opened.toLocaleString()} opened · ${a.clicked.toLocaleString()} clicked${a.bots ? ` · ${a.bots} bot/scanner hits excluded` : ""}`}>
          {series.length === 0 ? (
            <EmptyState icon="eye" title="No opens or clicks yet">
              Activity shows up here within seconds of someone opening the email.
            </EmptyState>
          ) : (
            <BarChart
              data={series.map(([k, v]) => ({ key: k, value: v.opens + v.clicks, label: label(k), tip: [label(k), `${v.opens} opens`, `${v.clicks} clicks`] }))}
              ariaLabel="Opens and clicks over time"
              height={160}
            />
          )}
        </Card>
      )}

      {tracking && a.links.length > 0 && (
        <Card title="Top links" padded={false}>
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-zinc-500">
              <tr className="border-b border-zinc-100 dark:border-zinc-800">
                <th className="px-5 py-2.5 font-medium">Link</th>
                <th className="px-3 py-2.5 text-right font-medium">Clicks</th>
                <th className="px-5 py-2.5 text-right font-medium">Unique</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {a.links.map((l) => (
                <tr key={l.url}>
                  <td className="max-w-md truncate px-5 py-2.5">
                    <a href={l.url} target="_blank" rel="noreferrer noopener" className="text-indigo-600 hover:underline dark:text-indigo-400">
                      {l.url}
                    </a>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{l.clicks}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{l.unique}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {tracking && a.device.length > 0 && (
        <div className="grid gap-6 md:grid-cols-3">
          <Breakdown title="Devices" icon="phone" rows={a.device} total={a.device.reduce((n, d) => n + d.count, 0)} />
          <Breakdown title="Operating systems" icon="monitor" rows={a.os} total={a.os.reduce((n, d) => n + d.count, 0)} />
          <Breakdown title="Email apps & browsers" icon="globe" rows={a.browser} total={a.browser.reduce((n, d) => n + d.count, 0)} />
        </div>
      )}

      {tracking && a.map.countries.some((x) => x.key !== "Unknown") && (
        <Card title="Where people opened and clicked" description="Approximate locations from IP addresses">
          <Suspense fallback={<div className="aspect-[2/1] w-full animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-900" />}>
            <ScanMap data={a.map} total={a.map.countries.reduce((n, x) => n + x.count, 0)} nouns={["open or click", "opens & clicks"]} />
          </Suspense>
        </Card>
      )}

      {a.qr && (
        <Card title="Personal QR codes" description="Each recipient got their own trackable QR code">
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="Generated" value={a.qr.generated} icon="qr" />
            <StatCard label="Recipients who scanned" value={a.qr.scanned} icon="user" tone="text-emerald-600 bg-emerald-50 dark:bg-emerald-500/10" />
            <StatCard label="Total scans" value={a.qr.scans} icon="eye" tone="text-indigo-600 bg-indigo-50 dark:bg-indigo-500/10" />
          </div>
        </Card>
      )}
    </>
  );
}
