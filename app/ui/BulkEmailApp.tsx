"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import CampaignsPanel from "./CampaignsPanel";
import { api, Button, Field, Icon, inputCls, json, Modal, signOut, UiProvider, useUi, type IconName } from "./common";
import ContactsPanel from "./ContactsPanel";
import DeliverabilityPanel from "./DeliverabilityPanel";
import QrPanel from "./QrPanel";
import SendPanel from "./SendPanel";
import SettingsPanel from "./SettingsPanel";
import SmtpPanel from "./SmtpPanel";
import TemplatesPanel from "./TemplatesPanel";
import { WorkspaceCtx, type WorkspaceInfo } from "./workspace";

type Me = { id: string; email: string; name: string; picture: string | null };
type Tab = "send" | "campaigns" | "templates" | "contacts" | "qr" | "smtp" | "deliverability" | "settings" | "team" | "billing" | "developers";
type WsItem = { id: string; name: string; role: string; plan: string; personal: boolean; current: boolean };

const GROUPS: { label: string; tabs: { key: Tab; label: string; icon: IconName; hint: string }[] }[] = [
  {
    label: "Email",
    tabs: [
      { key: "send", label: "New Campaign", icon: "send", hint: "Pick recipients & send" },
      { key: "campaigns", label: "Campaigns", icon: "queue", hint: "Delivery & engagement" },
      { key: "templates", label: "Templates", icon: "template", hint: "Write & preview" },
      { key: "contacts", label: "Contacts", icon: "user", hint: "Lists & unsubscribes" },
    ],
  },
  { label: "QR", tabs: [{ key: "qr", label: "QR Codes", icon: "qr", hint: "Generate & track scans" }] },
  {
    label: "Settings",
    tabs: [
      { key: "smtp", label: "SMTP", icon: "server", hint: "Mail server" },
      { key: "deliverability", label: "Deliverability", icon: "check", hint: "SPF, DKIM & spam check" },
      { key: "settings", label: "Workspace", icon: "edit", hint: "Team, billing, API" },
    ],
  },
];
const ALL_TABS: Tab[] = [...GROUPS.flatMap((g) => g.tabs.map((t) => t.key)), "team", "billing", "developers"];

const isTab = (v: string): v is Tab => (ALL_TABS as string[]).includes(v);
const readHash = (): Tab => {
  const h = window.location.hash.slice(1);
  return isTab(h) ? h : "send";
};
const subscribeHash = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

type Status = { smtp: boolean; queued: number; failed: number };

export default function BulkEmailApp() {
  return (
    <UiProvider>
      <Shell />
    </UiProvider>
  );
}

function Shell() {
  const tab = useSyncExternalStore(subscribeHash, readHash, () => "send" as Tab);
  const [focusCampaign, setFocusCampaign] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({ smtp: true, queued: 0, failed: 0 });
  const [me, setMe] = useState<Me | null>(null);
  const [ws, setWs] = useState<WorkspaceInfo | null>(null);
  const [wsVersion, setWsVersion] = useState(0); // bump to remount panels after switching workspace

  const loadWs = useCallback(() => {
    api<WorkspaceInfo>("/api/workspace").then(setWs, () => {});
  }, []);

  useEffect(() => {
    api<Me>("/api/auth/me").then(setMe, () => {});
    const t = setTimeout(loadWs, 0);
    return () => clearTimeout(t);
  }, [loadWs]);

  const loadStatus = useCallback(async () => {
    const [smtp, campaigns] = await Promise.all([
      api<object | null>("/api/smtp").catch(() => null),
      api<{ pending: number | null; failed: number | null; released: boolean }[]>("/api/campaigns").catch(() => []),
    ]);
    setStatus({
      smtp: !!smtp,
      queued: campaigns.filter((c) => c.released).reduce((n, c) => n + (c.pending ?? 0), 0),
      failed: campaigns.reduce((n, c) => n + (c.failed ?? 0), 0),
    });
  }, []);

  useEffect(() => {
    const first = setTimeout(loadStatus, 0);
    const t = setInterval(loadStatus, 4000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [loadStatus, tab, wsVersion]);

  const go = (t: Tab) => {
    window.history.pushState(null, "", `#${t}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    window.scrollTo({ top: 0 });
  };
  const switched = () => {
    loadWs();
    setWsVersion((v) => v + 1);
    setFocusCampaign(null);
  };

  const usage = ws?.plan.emailsPerMonth ? Math.min(1, ws.usage.sent / ws.plan.emailsPerMonth) : null;

  return (
    <WorkspaceCtx.Provider value={{ ws, reload: loadWs }}>
      <div className="flex min-h-screen w-full flex-col lg:flex-row">
        <aside className="sticky top-0 z-30 border-b border-zinc-200 bg-white/80 backdrop-blur-xl lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-b-0 dark:border-zinc-800 dark:bg-zinc-950/80">
          <div className="flex items-center gap-2.5 px-4 py-3 lg:px-4 lg:pt-5 lg:pb-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-500/30">
              <Icon name="mail" className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <WorkspaceSwitcher ws={ws} onSwitched={switched} />
            </div>
            <div className="lg:hidden">
              <AccountMenu me={me} compact />
            </div>
          </div>

          <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:overflow-y-auto lg:pb-2">
            {GROUPS.map((g) => (
              <div key={g.label} className="contents lg:block lg:pb-2">
                <p className="hidden px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase lg:block">{g.label}</p>
                {g.tabs.map((t) => {
                  const active = tab === t.key || (t.key === "settings" && ["team", "billing", "developers"].includes(tab));
                  const badge =
                    t.key === "smtp" && !status.smtp ? (
                      <span className="h-2 w-2 rounded-full bg-amber-500" title="Not configured" />
                    ) : t.key === "campaigns" && status.queued > 0 ? (
                      <span className="rounded-full bg-indigo-600 px-1.5 text-[10px] font-semibold text-white">{status.queued}</span>
                    ) : t.key === "campaigns" && status.failed > 0 ? (
                      <span className="rounded-full bg-rose-600 px-1.5 text-[10px] font-semibold text-white">{status.failed}</span>
                    ) : null;
                  return (
                    <button
                      key={t.key}
                      onClick={() => go(t.key)}
                      className={`group flex w-full shrink-0 items-center gap-3 rounded-xl px-3 py-2 text-left text-sm transition lg:py-2 ${
                        active ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
                      }`}
                    >
                      <Icon name={t.icon} className={`h-[18px] w-[18px] ${active ? "" : "text-zinc-400 group-hover:text-zinc-600"}`} />
                      <span className="flex-1 whitespace-nowrap">
                        <span className="block font-medium">{t.label}</span>
                        <span className="hidden text-xs text-zinc-400 lg:block">{t.hint}</span>
                      </span>
                      {badge}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="hidden space-y-2 px-3 pb-4 lg:block">
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex items-center gap-2 font-medium">
                <span className="relative flex h-2 w-2">
                  {status.queued > 0 && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-indigo-400 opacity-75" />}
                  <span className={`relative inline-flex h-2 w-2 rounded-full ${status.queued > 0 ? "bg-indigo-500" : status.smtp ? "bg-emerald-500" : "bg-amber-500"}`} />
                </span>
                {status.queued > 0 ? "Sending…" : status.smtp ? "Queue idle" : "SMTP not configured"}
              </div>
              <p className="mt-1 text-zinc-500">
                {status.queued} queued · {status.failed} failed
              </p>
              {usage !== null && ws && (
                <button onClick={() => go("billing")} className="mt-2 block w-full text-left">
                  <div className="h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                    <div className={`h-full rounded-full ${usage > 0.9 ? "bg-rose-500" : "bg-indigo-500"}`} style={{ width: `${usage * 100}%` }} />
                  </div>
                  <p className="mt-1 text-zinc-500">
                    {ws.usage.sent.toLocaleString()} / {ws.plan.emailsPerMonth!.toLocaleString()} emails this month · {ws.plan.name}
                  </p>
                </button>
              )}
            </div>
            <AccountMenu me={me} />
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
          {ws?.role === "viewer" && (
            <div className="mx-auto mb-6 max-w-6xl rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:ring-amber-900">
              You have <b>view-only</b> access to {ws.name}. Ask an admin for editor access to make changes.
            </div>
          )}
          <div key={`${tab}-${wsVersion}`} className="animate-fade-in mx-auto max-w-6xl">
            {tab === "smtp" && <SmtpPanel onSaved={loadStatus} />}
            {tab === "templates" && <TemplatesPanel />}
            {tab === "send" && (
              <SendPanel
                smtpReady={status.smtp}
                onGo={go}
                onQueued={(id) => {
                  setFocusCampaign(id);
                  go("campaigns");
                }}
              />
            )}
            {tab === "campaigns" && <CampaignsPanel initialId={focusCampaign} onNew={() => go("send")} />}
            {tab === "contacts" && <ContactsPanel />}
            {tab === "qr" && <QrPanel />}
            {tab === "deliverability" && <DeliverabilityPanel onGo={go} />}
            {(tab === "settings" || tab === "team" || tab === "billing" || tab === "developers") && (
              <SettingsPanel section={tab === "settings" ? "team" : tab} onSection={(s) => go(s)} onWorkspaceChanged={switched} />
            )}
          </div>
        </main>
      </div>
    </WorkspaceCtx.Provider>
  );
}

/** Current workspace name + menu to switch or create workspaces. */
function WorkspaceSwitcher({ ws, onSwitched }: { ws: WorkspaceInfo | null; onSwitched: () => void }) {
  const { toast } = useUi();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<WsItem[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    api<WsItem[]>("/api/workspaces").then(setList, () => {});
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  async function switchTo(id: string) {
    await api("/api/workspaces/switch", json("POST", { id }));
    setOpen(false);
    onSwitched();
  }
  async function create() {
    try {
      await api("/api/workspaces", json("POST", { name }));
      setCreating(false);
      setName("");
      toast("ok", "Workspace created", "Invite your team from Workspace → Team.");
      onSwitched();
    } catch (e) {
      toast("err", "Could not create workspace", (e as Error).message);
    }
  }

  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-1 rounded-lg text-left leading-tight" aria-haspopup="menu" aria-expanded={open}>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{ws?.name ?? "Bulk Mailer"}</span>
          <span className="block truncate text-xs text-zinc-500">
            {ws ? `${ws.plan.name} · ${ws.role}` : "Loading…"}
          </span>
        </span>
        <Icon name="chevronDown" className="h-4 w-4 shrink-0 text-zinc-400" />
      </button>
      {open && (
        <div role="menu" className="animate-pop-in absolute top-full left-0 z-40 mt-2 w-64 overflow-hidden rounded-xl border border-zinc-200 bg-white p-1 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
          <p className="px-3 pt-1.5 pb-1 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">Workspaces</p>
          {list?.map((w) => (
            <button key={w.id} role="menuitem" onClick={() => void switchTo(w.id)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{w.name}</span>
                <span className="block text-xs text-zinc-500">
                  {w.personal ? "Personal" : "Team"} · {w.role} · {w.plan}
                </span>
              </span>
              {w.current && <Icon name="check" className="h-4 w-4 text-indigo-600" />}
            </button>
          ))}
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setCreating(true);
            }}
            className="mt-1 flex w-full items-center gap-2 rounded-lg border-t border-zinc-100 px-3 py-2 text-left text-sm text-indigo-600 hover:bg-zinc-50 dark:border-zinc-800 dark:text-indigo-400 dark:hover:bg-zinc-800"
          >
            <Icon name="plus" className="h-4 w-4" /> New team workspace
          </button>
        </div>
      )}
      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="New team workspace"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button onClick={() => void create()} disabled={!name.trim()}>
              Create
            </Button>
          </>
        }
      >
        <p className="mb-4 text-zinc-500">A shared space with its own SMTP settings, templates, contacts, campaigns, QR codes and plan. You&apos;ll be the owner.</p>
        <Field label="Name">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Marketing" autoFocus onKeyDown={(e) => e.key === "Enter" && name.trim() && void create()} />
        </Field>
      </Modal>
    </div>
  );
}

/** Signed-in user + sign-out. Rendered even before /api/auth/me loads so sign-out is always reachable. */
function AccountMenu({ me, compact = false }: { me: Me | null; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const signOutBtn = (
    <button
      onClick={() => void signOut()}
      className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
    >
      <Icon name="logout" className="h-4 w-4" />
      Sign out
    </button>
  );

  if (!compact) {
    return (
      <div className="rounded-xl border border-zinc-200 p-1.5 dark:border-zinc-800">
        {me && (
          <div className="flex items-center gap-2.5 px-1.5 py-1.5">
            <Avatar me={me} />
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-sm font-medium">{me.name || me.email.split("@")[0]}</p>
              <p className="truncate text-xs text-zinc-500">{me.email}</p>
            </div>
          </div>
        )}
        {signOutBtn}
      </div>
    );
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center rounded-full p-0.5"
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {me ? <Avatar me={me} /> : <span className="grid h-8 w-8 place-items-center rounded-full bg-zinc-100 text-zinc-500 dark:bg-zinc-800"><Icon name="logout" className="h-4 w-4" /></span>}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-2 w-60 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-lg dark:border-zinc-800 dark:bg-zinc-950">
          {me && (
            <div className="border-b border-zinc-100 px-3 py-2 dark:border-zinc-800">
              <p className="truncate text-sm font-medium">{me.name || me.email.split("@")[0]}</p>
              <p className="truncate text-xs text-zinc-500">{me.email}</p>
            </div>
          )}
          <div className="pt-1">{signOutBtn}</div>
        </div>
      )}
    </div>
  );
}

function Avatar({ me }: { me: Me }) {
  const initials = (me.name || me.email)
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
  return me.picture ? (
    // Google profile photos are external URLs; a plain <img> avoids next/image remotePatterns config.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={me.picture} alt="" referrerPolicy="no-referrer" className="h-8 w-8 shrink-0 rounded-full object-cover ring-2 ring-white dark:ring-zinc-900" />
  ) : (
    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">{initials}</span>
  );
}
