"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, Badge, Button, Callout, Card, EmptyState, Field, Icon, inputCls, json, Modal, PageHeader, useUi } from "./common";
import { Segmented } from "./SendPanel";
import { can, useWorkspace, useWorkspaceReload, type Role } from "./workspace";

type Section = "team" | "billing" | "developers";
const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");

export default function SettingsPanel({ section, onSection, onWorkspaceChanged }: { section: Section; onSection: (s: Section) => void; onWorkspaceChanged: () => void }) {
  const ws = useWorkspace();
  return (
    <>
      <PageHeader title={ws?.name ?? "Workspace"} description="Team, plan and developer settings for this workspace." />
      <div className="mb-6">
        <Segmented
          value={section}
          onChange={onSection}
          options={[
            { value: "team", label: "Team" },
            { value: "billing", label: "Plan & billing" },
            { value: "developers", label: "Developers & domain" },
          ]}
        />
      </div>
      {section === "team" && <Team onWorkspaceChanged={onWorkspaceChanged} />}
      {section === "billing" && <Billing />}
      {section === "developers" && <Developers />}
    </>
  );
}

/* ------------------------------------------------------------------ Team */

type Member = { userId: string; role: Role; name: string; email: string; picture: string | null; you: boolean; since: string };
type Invite = { id: string; email: string; role: Role; expiresAt: string };
type AuditRow = { at: string; action: string; target: string | null; by: string; meta: Record<string, unknown> | null };

const ROLE_HELP: Record<Role, string> = {
  owner: "Everything, including billing and deleting the workspace",
  admin: "Manage team, SMTP, domain, API keys and webhooks",
  editor: "Create and send campaigns, templates, contacts and QR codes",
  viewer: "Read-only access to campaigns and reports",
};

function Team({ onWorkspaceChanged }: { onWorkspaceChanged: () => void }) {
  const { toast, confirm } = useUi();
  const ws = useWorkspace();
  const reloadWs = useWorkspaceReload();
  const admin = can(ws, "admin");
  const [data, setData] = useState<{ members: Member[]; invites: Invite[] } | null>(null);
  const [audit, setAudit] = useState<AuditRow[] | null>(null);
  const [inviting, setInviting] = useState(false);
  const [name, setName] = useState(ws?.name ?? "");

  const load = useCallback(() => {
    api<{ members: Member[]; invites: Invite[] }>("/api/team").then(setData);
    if (admin) api<AuditRow[]>("/api/team/audit").then(setAudit, () => {});
  }, [admin]);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function setRole(m: Member, role: Role) {
    try {
      await api(`/api/team/members/${m.userId}`, json("PATCH", { role }));
      toast("ok", `${m.name || m.email} is now ${role}`);
      load();
    } catch (e) {
      toast("err", "Could not change role", (e as Error).message);
    }
  }
  async function remove(m: Member) {
    const ok = await confirm({ title: m.you ? "Leave this workspace?" : `Remove ${m.name || m.email}?`, body: m.you ? "You'll lose access until someone invites you again." : "They lose access to this workspace immediately.", confirmLabel: m.you ? "Leave" : "Remove", danger: true });
    if (!ok) return;
    try {
      await api(`/api/team/members/${m.userId}`, { method: "DELETE" });
      if (m.you) onWorkspaceChanged();
      else load();
    } catch (e) {
      toast("err", "Could not remove", (e as Error).message);
    }
  }
  async function revoke(i: Invite) {
    await api(`/api/team/invites?id=${i.id}`, { method: "DELETE" });
    load();
  }
  async function rename() {
    try {
      await api("/api/workspace", json("PATCH", { name }));
      toast("ok", "Workspace renamed");
      reloadWs();
    } catch (e) {
      toast("err", "Could not rename", (e as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      {admin && (
        <Card title="Workspace name">
          <div className="flex gap-2">
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
            <Button onClick={() => void rename()} disabled={!name.trim() || name === ws?.name}>
              Save
            </Button>
          </div>
        </Card>
      )}

      <Card
        padded={false}
        title="Members"
        description={ws?.plan.seats ? `${ws.usage.members} of ${ws.plan.seats} seats used on ${ws.plan.name}` : undefined}
        actions={
          admin ? (
            <Button icon="plus" onClick={() => setInviting(true)}>
              Invite
            </Button>
          ) : undefined
        }
      >
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
          {data?.members.map((m) => (
            <li key={m.userId} className="flex flex-wrap items-center gap-3 px-5 py-3">
              {m.picture ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.picture} alt="" referrerPolicy="no-referrer" className="h-9 w-9 rounded-full object-cover" />
              ) : (
                <span className="grid h-9 w-9 place-items-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">{(m.name || m.email)[0]?.toUpperCase()}</span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {m.name || m.email} {m.you && <span className="text-zinc-400">(you)</span>}
                </p>
                <p className="truncate text-xs text-zinc-500">{m.email}</p>
              </div>
              {admin && !m.you ? (
                <select className={`${inputCls} w-32 py-1.5`} value={m.role} onChange={(e) => void setRole(m, e.target.value as Role)} aria-label={`Role for ${m.email}`}>
                  {(["owner", "admin", "editor", "viewer"] as Role[]).map((r) => (
                    <option key={r} value={r} disabled={r === "owner" && ws?.role !== "owner"}>
                      {r}
                    </option>
                  ))}
                </select>
              ) : (
                <Badge tone={m.role === "owner" ? "indigo" : "zinc"}>{m.role}</Badge>
              )}
              {((admin && !m.you) || (m.you && !ws?.personal)) && (
                <Button variant="ghost" icon={m.you ? "logout" : "trash"} aria-label={m.you ? "Leave workspace" : `Remove ${m.email}`} className="px-2 text-rose-600" onClick={() => void remove(m)} />
              )}
            </li>
          ))}
          {data?.invites.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <span className="grid h-9 w-9 place-items-center rounded-full border-2 border-dashed border-zinc-300 text-zinc-400 dark:border-zinc-700">
                <Icon name="mail" className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{i.email}</p>
                <p className="text-xs text-zinc-500">Invited as {i.role} · expires {fmtDate(i.expiresAt)}</p>
              </div>
              <Badge tone="amber">pending</Badge>
              {admin && (
                <Button variant="ghost" className="text-xs" onClick={() => void revoke(i)}>
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
        <div className="grid gap-2 border-t border-zinc-100 px-5 py-4 text-xs text-zinc-500 sm:grid-cols-2 dark:border-zinc-800">
          {(Object.entries(ROLE_HELP) as [Role, string][]).map(([r, h]) => (
            <p key={r}>
              <b className="text-zinc-700 capitalize dark:text-zinc-300">{r}</b> — {h}
            </p>
          ))}
        </div>
      </Card>

      {admin && (
        <Card padded={false} title="Activity log" description="Who did what in this workspace">
          {audit && audit.length === 0 ? (
            <EmptyState icon="clock" title="No activity yet" />
          ) : (
            <ul className="max-h-96 divide-y divide-zinc-100 overflow-auto dark:divide-zinc-800/70">
              {audit?.map((a, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-x-3 px-5 py-2.5 text-sm">
                  <span className="w-40 shrink-0 text-xs text-zinc-500 tabular-nums">{fmtDate(a.at)}</span>
                  <span className="font-medium">{a.by}</span>
                  <span className="text-zinc-600 dark:text-zinc-400">{a.action.replace(/[._]/g, " ")}</span>
                  {a.target && <span className="truncate text-zinc-500">{a.target}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {inviting && <InviteModal onClose={() => setInviting(false)} onDone={() => { setInviting(false); load(); reloadWs(); }} />}
    </div>
  );
}

function InviteModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { toast } = useUi();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("editor");
  const [send, setSend] = useState(true);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function invite() {
    setBusy(true);
    try {
      const r = await api<{ link: string; emailed: string | null }>("/api/team/invites", json("POST", { email, role, send }));
      setLink(r.link);
      if (r.emailed) toast(r.emailed === "sent" ? "ok" : "info", r.emailed === "sent" ? "Invitation emailed" : "Invitation created", r.emailed === "sent" ? undefined : r.emailed);
    } catch (e) {
      toast("err", "Could not invite", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={link ? onDone : onClose}
      title="Invite a teammate"
      footer={
        link ? (
          <Button onClick={onDone}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button loading={busy} disabled={!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)} onClick={() => void invite()}>Create invite</Button>
          </>
        )
      }
    >
      {link ? (
        <div className="space-y-3">
          <p>Share this link with {email}. It works once, for 7 days, and only for that Google account.</p>
          <div className="flex gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-zinc-100 px-3 py-2 font-mono text-xs dark:bg-zinc-900">{link}</code>
            <Button variant="secondary" icon="copy" onClick={() => void navigator.clipboard.writeText(link)}>Copy</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <Field label="Email (their Google account)">
            <input className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus inputMode="email" />
          </Field>
          <Field label="Role" hint={ROLE_HELP[role]}>
            <select className={inputCls} value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="admin">Admin</option>
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
            </select>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
            Also email the invitation (through this workspace&apos;s SMTP)
          </label>
        </div>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ Billing */

const PLAN_CARDS = [
  { id: "free", name: "Free", price: 0, emails: "500", seats: "1", extras: ["All sending features", "QR codes & analytics", "Contacts & lists"] },
  { id: "pro", name: "Pro", price: 19, emails: "25,000", seats: "3", extras: ["A/B testing", "API access", "Webhooks"] },
  { id: "business", name: "Business", price: 49, emails: "100,000", seats: "25", extras: ["Everything in Pro", "Custom short-link domain", "Priority support"] },
];

function Billing() {
  const { toast } = useUi();
  const ws = useWorkspace();
  const [busy, setBusy] = useState<string | null>(null);
  if (!ws) return null;
  const owner = ws.role === "owner";
  const used = ws.plan.emailsPerMonth ? Math.min(1, ws.usage.sent / ws.plan.emailsPerMonth) : 0;

  async function go(path: string, body?: unknown, key = path) {
    setBusy(key);
    try {
      const r = await api<{ url: string }>(path, json("POST", body ?? {}));
      window.location.href = r.url;
    } catch (e) {
      toast("err", "Billing", (e as Error).message);
      setBusy(null);
    }
  }

  if (!ws.billing.enabled) {
    return (
      <Card title="Self-hosted — no limits">
        <p className="text-sm text-zinc-500">
          Billing is off on this server, so every workspace gets unlimited emails, seats and features. To sell plans, set <code>STRIPE_SECRET_KEY</code>, <code>STRIPE_WEBHOOK_SECRET</code>, <code>STRIPE_PRICE_PRO</code> and <code>STRIPE_PRICE_BUSINESS</code>, and point a Stripe webhook at <code>/api/billing/webhook</code>.
        </p>
        <p className="mt-3 text-sm">
          Emails sent this month: <b>{ws.usage.sent.toLocaleString()}</b>
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card
        title={`Current plan: ${ws.plan.name}`}
        description={ws.billing.status ? `Subscription ${ws.billing.status}${ws.billing.periodEnd ? ` · renews ${fmtDate(ws.billing.periodEnd)}` : ""}` : "No subscription"}
        actions={
          owner && ws.plan.id !== "free" ? (
            <Button variant="secondary" loading={busy === "portal"} onClick={() => void go("/api/billing/portal", {}, "portal")}>
              Manage billing
            </Button>
          ) : undefined
        }
      >
        <div className="mb-1.5 flex justify-between text-sm">
          <span>Emails this month</span>
          <span className="tabular-nums">
            {ws.usage.sent.toLocaleString()} / {ws.plan.emailsPerMonth?.toLocaleString() ?? "∞"}
          </span>
        </div>
        <div className="h-2.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
          <div className={`h-full rounded-full ${used > 0.9 ? "bg-rose-500" : "bg-indigo-500"}`} style={{ width: `${used * 100}%` }} />
        </div>
        {used >= 1 && <p className="mt-2 text-sm text-rose-600">Monthly limit reached — sending is paused until next month or an upgrade.</p>}
      </Card>
      {!owner && <Callout tone="indigo">Only workspace owners can change the plan.</Callout>}
      <div className="grid gap-4 md:grid-cols-3">
        {PLAN_CARDS.map((p) => {
          const current = ws.plan.id === p.id;
          return (
            <div key={p.id} className={`flex flex-col rounded-2xl border bg-white p-5 dark:bg-zinc-950 ${current ? "border-indigo-500 ring-4 ring-indigo-500/10" : "border-zinc-200/80 dark:border-zinc-800"}`}>
              <p className="font-semibold">{p.name}</p>
              <p className="mt-2">
                <span className="text-3xl font-semibold">${p.price}</span> <span className="text-sm text-zinc-500">/ month</span>
              </p>
              <ul className="mt-4 flex-1 space-y-1.5 text-sm text-zinc-600 dark:text-zinc-400">
                <li>{p.emails} emails / month</li>
                <li>{p.seats} seat{p.seats === "1" ? "" : "s"}</li>
                {p.extras.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
              {current ? (
                <Badge tone="indigo">Current plan</Badge>
              ) : p.id === "free" ? null : (
                <Button className="mt-4" disabled={!owner || ws.plan.id !== "free"} loading={busy === p.id} onClick={() => void go("/api/billing/checkout", { plan: p.id }, p.id)}>
                  {ws.plan.id === "free" ? `Upgrade to ${p.name}` : "Change in “Manage billing”"}
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Developers & domain */

type ApiKey = { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null };
type Hook = { id: string; url: string; events: string[]; active: boolean; secret: string; lastStatus: number | null; lastError: string | null; lastAt: string | null };
type Domain = { host: string; verified: boolean; verifiedAt: string | null; records: { type: string; name: string; value: string }[] } | null;

function Developers() {
  const ws = useWorkspace();
  if (!can(ws, "admin")) return <Callout tone="indigo">Only admins can manage API keys, webhooks and domains.</Callout>;
  return (
    <div className="space-y-6">
      <ApiKeys />
      <ApiReference />
      <Webhooks />
      <InboundEvents />
      <ShortDomain />
    </div>
  );
}

function Upgrade({ feature }: { feature: string }) {
  return <Callout tone="indigo">{feature} — upgrade under Plan &amp; billing.</Callout>;
}

function ApiKeys() {
  const { toast, confirm } = useUi();
  const ws = useWorkspace();
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [name, setName] = useState("");
  const load = useCallback(() => api<ApiKey[]>("/api/settings/api-keys").then(setKeys), []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  async function create() {
    try {
      const r = await api<{ key: string }>("/api/settings/api-keys", json("POST", { name }));
      setCreated(r.key);
      setName("");
      load();
    } catch (e) {
      toast("err", "Could not create key", (e as Error).message);
    }
  }
  async function revoke(k: ApiKey) {
    if (!(await confirm({ title: `Revoke “${k.name}”?`, body: "Anything using this key stops working immediately.", confirmLabel: "Revoke", danger: true }))) return;
    await api(`/api/settings/api-keys?id=${k.id}`, { method: "DELETE" });
    load();
  }
  return (
    <Card title="API keys" description="Act as an editor of this workspace from your own code: Authorization: Bearer <key>">
      {!ws?.plan.features.api ? (
        <Upgrade feature="API access is available on Pro and Business" />
      ) : (
        <>
          <div className="flex gap-2">
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Key name, e.g. “CRM sync”" />
            <Button icon="plus" onClick={() => void create()}>
              Create key
            </Button>
          </div>
          {created && (
            <div className="mt-4 space-y-2">
              <Callout tone="green">Copy this key now — it won&apos;t be shown again.</Callout>
              <div className="flex gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg bg-zinc-100 px-3 py-2 font-mono text-xs dark:bg-zinc-900">{created}</code>
                <Button variant="secondary" icon="copy" onClick={() => void navigator.clipboard.writeText(created)}>Copy</Button>
              </div>
            </div>
          )}
          {keys && keys.length > 0 && (
            <ul className="mt-4 divide-y divide-zinc-100 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {keys.map((k) => (
                <li key={k.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <Icon name="lock" className="h-4 w-4 text-zinc-400" />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{k.name}</span> <code className="ml-2 text-xs text-zinc-500">{k.prefix}</code>
                    <span className="block text-xs text-zinc-500">Created {fmtDate(k.createdAt)} · last used {k.lastUsedAt ? fmtDate(k.lastUsedAt) : "never"}</span>
                  </span>
                  <Button variant="ghost" className="text-xs text-rose-600" onClick={() => void revoke(k)}>Revoke</Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}

function ApiReference() {
  const base = typeof window !== "undefined" ? window.location.origin : "";
  const rows: [string, string, string][] = [
    ["POST", "/api/campaigns", "Send: { templateId | subject+body, recipients: [{ email, ...fields }] | listId | tag, scheduledAt?, trackOpens?, trackClicks?, utm?, ab?, qr? }"],
    ["GET", "/api/campaigns", "List campaigns with delivery and engagement counts"],
    ["GET", "/api/campaigns/:id/analytics", "Opens, clicks, links, devices, locations, A/B results"],
    ["GET", "/api/campaigns/:id/report", "CSV report per recipient"],
    ["POST", "/api/contacts", "Add contacts: { contacts: [{ email, fields }], listId?, tags? }"],
    ["GET", "/api/contacts", "Search contacts: ?q=&list=&tag=&page="],
    ["POST", "/api/suppressions", "Add to do-not-email list: { emails: [...] }"],
    ["POST", "/api/qr", "Create a QR code: { name, type, targetUrl | content, utm?, design? }"],
    ["GET", "/api/qr/:id", "QR code + scan analytics: ?range=30d"],
  ];
  return (
    <Card title="API reference" description="JSON over HTTPS. Same endpoints the app uses.">
      <pre className="overflow-x-auto rounded-xl bg-zinc-950 p-4 text-xs text-zinc-100">
        {`curl ${base}/api/campaigns \\
  -H "Authorization: Bearer bm_live_…" \\
  -H "Content-Type: application/json" \\
  -d '{"templateId":"…","recipients":[{"email":"ann@example.com","name":"Ann"}]}'`}
      </pre>
      <table className="mt-4 w-full text-left text-sm">
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {rows.map(([m, p, d]) => (
            <tr key={m + p}>
              <td className="py-2 pr-3 align-top">
                <Badge tone={m === "GET" ? "green" : "indigo"}>{m}</Badge>
              </td>
              <td className="py-2 pr-3 align-top font-mono text-xs whitespace-nowrap">{p}</td>
              <td className="py-2 text-xs text-zinc-500">{d}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Webhooks() {
  const { toast, confirm } = useUi();
  const ws = useWorkspace();
  const [data, setData] = useState<{ events: string[]; hooks: Hook[] } | null>(null);
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<string[]>(["*"]);
  const [shown, setShown] = useState<string | null>(null);
  const load = useCallback(() => api<{ events: string[]; hooks: Hook[] }>("/api/settings/webhooks").then(setData), []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  async function add() {
    try {
      await api("/api/settings/webhooks", json("POST", { url, events }));
      setUrl("");
      load();
    } catch (e) {
      toast("err", "Could not add webhook", (e as Error).message);
    }
  }
  async function test(h: Hook) {
    const r = await api<{ status: number | null; error: string | null }>(`/api/settings/webhooks/${h.id}/test`, { method: "POST" });
    toast(r.error ? "err" : "ok", r.error ? "Test failed" : `Endpoint answered ${r.status}`, r.error ?? undefined);
    load();
  }
  async function toggle(h: Hook) {
    await api(`/api/settings/webhooks/${h.id}`, json("PATCH", { active: !h.active }));
    load();
  }
  async function remove(h: Hook) {
    if (!(await confirm({ title: "Delete webhook?", body: h.url, confirmLabel: "Delete", danger: true }))) return;
    await api(`/api/settings/webhooks/${h.id}`, { method: "DELETE" });
    load();
  }
  return (
    <Card title="Webhooks" description="We POST JSON to your URL when things happen. Verify X-BulkMailer-Signature (t=…,v1=HMAC-SHA256(secret, “t.body”)).">
      {!ws?.plan.features.webhooks ? (
        <Upgrade feature="Webhooks are available on Pro and Business" />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <input className={`${inputCls} min-w-60 flex-1`} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/webhooks/bulkmailer" />
            <Button icon="plus" disabled={!url.trim()} onClick={() => void add()}>
              Add endpoint
            </Button>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {["*", ...(data?.events ?? [])].map((e) => {
              const on = events.includes(e);
              return (
                <button
                  key={e}
                  onClick={() => setEvents((s) => (e === "*" ? ["*"] : on ? s.filter((x) => x !== e) : [...s.filter((x) => x !== "*"), e]))}
                  className={`rounded-full px-2.5 py-1 font-mono text-xs transition ${on ? "bg-indigo-600 text-white" : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"}`}
                >
                  {e === "*" ? "all events" : e}
                </button>
              );
            })}
          </div>
          {data && data.hooks.length > 0 && (
            <ul className="mt-4 space-y-2">
              {data.hooks.map((h) => (
                <li key={h.id} className="rounded-xl border border-zinc-200 p-3 text-sm dark:border-zinc-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">{h.url}</span>
                    <Badge tone={!h.active ? "zinc" : h.lastError ? "red" : h.lastStatus ? "green" : "zinc"} dot>
                      {!h.active ? "disabled" : h.lastError ? h.lastError : h.lastStatus ? `last ${h.lastStatus}` : "no deliveries yet"}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-zinc-500">{h.events.includes("*") ? "All events" : h.events.join(", ")}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <Button variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => void test(h)}>Send test</Button>
                    <Button variant="ghost" className="text-xs" onClick={() => setShown(shown === h.id ? null : h.id)}>{shown === h.id ? "Hide secret" : "Show secret"}</Button>
                    <Button variant="ghost" className="text-xs" onClick={() => void toggle(h)}>{h.active ? "Disable" : "Enable"}</Button>
                    <Button variant="ghost" className="text-xs text-rose-600" onClick={() => void remove(h)}>Delete</Button>
                  </div>
                  {shown === h.id && <code className="mt-2 block truncate rounded-lg bg-zinc-100 px-2 py-1 font-mono text-xs dark:bg-zinc-900">{h.secret}</code>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}

function InboundEvents() {
  const { toast } = useUi();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    api<{ url: string }>("/api/settings/inbound").then((r) => setUrl(r.url), () => {});
  }, []);
  async function rotate() {
    const r = await api<{ url: string }>("/api/settings/inbound", { method: "POST" });
    setUrl(r.url);
    toast("ok", "New URL created", "Update it in your email provider — the old one stopped working.");
  }
  return (
    <Card title="Bounce & complaint events from your provider" description="Paste this URL into Amazon SES (SNS), SendGrid, Mailgun or Postmark event webhooks. Bounces and spam complaints are added to the do-not-email list.">
      <CopyRow value={url ?? "…"} extra={<Button variant="ghost" className="text-xs" onClick={() => void rotate()}>Rotate</Button>} />
    </Card>
  );
}

function ShortDomain() {
  const { toast, confirm } = useUi();
  const ws = useWorkspace();
  const [d, setD] = useState<Domain | undefined>(undefined);
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Domain>("/api/settings/domain").then(setD), []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  async function save() {
    try {
      await api("/api/settings/domain", json("PUT", { host }));
      load();
    } catch (e) {
      toast("err", "Could not set domain", (e as Error).message);
    }
  }
  async function verify() {
    setBusy(true);
    try {
      const r = await api<{ verified: boolean; error?: string }>("/api/settings/domain", { method: "POST" });
      toast(r.verified ? "ok" : "err", r.verified ? "Domain verified" : "Not verified yet", r.error);
      load();
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!(await confirm({ title: "Remove custom domain?", body: "New QR codes and links use the default domain. Codes already printed with the custom domain stop working if you remove its DNS.", confirmLabel: "Remove", danger: true }))) return;
    await api("/api/settings/domain", { method: "DELETE" });
    load();
  }
  return (
    <Card title="Custom short-link domain" description="Use go.yourbrand.com for QR codes, tracked links and unsubscribe links.">
      {!ws?.plan.features.customDomain ? (
        <Upgrade feature="Custom domains are available on Business" />
      ) : d === undefined ? null : !d ? (
        <div className="flex gap-2">
          <input className={inputCls} value={host} onChange={(e) => setHost(e.target.value)} placeholder="go.yourbrand.com" />
          <Button disabled={!host.trim()} onClick={() => void save()}>Add domain</Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-sm">{d.host}</span>
            <Badge tone={d.verified ? "green" : "amber"} dot>{d.verified ? "Verified" : "Waiting for DNS"}</Badge>
            <span className="flex-1" />
            {!d.verified && <Button icon="retry" loading={busy} onClick={() => void verify()}>Verify</Button>}
            <Button variant="ghost" className="text-rose-600" onClick={() => void remove()}>Remove</Button>
          </div>
          <div>
            <p className="mb-2 text-sm">Add these DNS records at your domain provider:</p>
            <div className="space-y-2">
              {d.records.map((r) => (
                <div key={r.type} className="grid gap-1 rounded-xl border border-zinc-200 p-3 text-xs sm:grid-cols-[4rem_1fr_1fr] dark:border-zinc-800">
                  <Badge>{r.type}</Badge>
                  <code className="truncate font-mono">{r.name}</code>
                  <code className="truncate font-mono">{r.value}</code>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-zinc-500">The server must also serve HTTPS for this hostname (e.g. a reverse proxy with automatic certificates).</p>
          </div>
        </div>
      )}
    </Card>
  );
}

function CopyRow({ value, extra }: { value: string; extra?: ReactNode }) {
  return (
    <div className="flex gap-2">
      <code className="min-w-0 flex-1 truncate rounded-lg bg-zinc-100 px-3 py-2 font-mono text-xs dark:bg-zinc-900">{value}</code>
      <Button variant="secondary" icon="copy" onClick={() => void navigator.clipboard.writeText(value)}>Copy</Button>
      {extra}
    </div>
  );
}
