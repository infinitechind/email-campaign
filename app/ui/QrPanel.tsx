"use client";

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { QR_TYPES } from "@/lib/qrTypes";
import { SIZES, withDefaults, DOT_STYLES } from "@/lib/qrDesign";
import { api, Badge, Button, Callout, Card, EmptyState, Field, Icon, inputCls, json, Modal, PageHeader, useUi, type IconName } from "./common";
import { DownloadControls, QrEditor, QrImage, qrPng, type Qr } from "./QrDesigner";
import { zip } from "./zip";
import { can, useWorkspace } from "./workspace";

// The map (d3 + world shapes, ~750 KB) only loads when a QR code with located scans is shown.
const ScanMap = lazy(() => import("./ScanMap"));

/* ------------------------------------------------------------------ Types */

type Bucket = { key: string; count: number };
type PlaceBucket = Bucket & { country: string; region?: string };
type Analytics = {
  total: number;
  unique: number;
  bots: number;
  first_scan: string | null;
  last_scan: string | null;
  daily: { date: string; scans: number; unique: number }[];
  hourly: number[];
  device: Bucket[];
  os: Bucket[];
  browser: Bucket[];
  country: Bucket[];
  region: PlaceBucket[];
  city: PlaceBucket[];
  referrer: Bucket[];
  language: Bucket[];
  map: import("./ScanMap").MapData;
  recent: { at: string; device: string; os: string; browser: string; country: string; region: string; city: string; referrer: string; new_visitor: boolean }[];
};
type Range = "7d" | "30d" | "90d" | "all";

const RANGES: { key: Range; label: string }[] = [
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "90d", label: "90 days" },
  { key: "all", label: "All time" },
];
const TZ = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
const LIVE_MS = 5000;

const nf = new Intl.NumberFormat();
const fmtDate = (s: string) => new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const fmtDay = (d: string, long = false) =>
  new Date(`${d}T12:00:00`).toLocaleDateString(undefined, long ? { weekday: "short", month: "short", day: "numeric", year: "numeric" } : { month: "short", day: "numeric" });

function ago(s: string | null | undefined, now: number): string {
  if (!s) return "Never";
  const sec = Math.max(0, Math.round((now - new Date(s).getTime()) / 1000));
  if (sec < 60) return "Just now";
  if (sec < 3600) return `${Math.floor(sec / 60)} min ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} h ago`;
  return `${Math.floor(sec / 86400)} d ago`;
}

const COUNTRY = typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames(undefined, { type: "region" }) : null;
const countryName = (c: string) => {
  if (c === "Unknown") return "Unknown";
  try {
    return COUNTRY?.of(c) ?? c;
  } catch {
    return c;
  }
};

const isLocalUrl = (u: string) => {
  try {
    return /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(new URL(u).hostname);
  } catch {
    return false;
  }
};

/* ------------------------------------------------------------------ Panel */

export default function QrPanel() {
  const { toast, confirm } = useUi();
  const [list, setList] = useState<Qr[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [range, setRange] = useState<Range>("30d");
  const [detail, setDetail] = useState<{ qr: Qr; analytics: Analytics } | null>(null);
  const [editor, setEditor] = useState<{ mode: "create" } | { mode: "edit"; qr: Qr } | null>(null);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [bulk, setBulk] = useState(false);
  const ws = useWorkspace();
  const [now, setNow] = useState(0); // set on each refresh (no clock reads during prerender)

  const refresh = useCallback(async () => {
    const items = await api<Qr[]>("/api/qr");
    setList(items);
    const id = selected && items.some((q) => q.id === selected) ? selected : (items[0]?.id ?? null);
    if (id !== selected) setSelected(id);
    if (id) {
      const d = await api<{ qr: Qr; analytics: Analytics }>(`/api/qr/${id}?range=${range}&tz=${encodeURIComponent(TZ)}`).catch(() => null);
      setDetail(d);
    } else setDetail(null);
    setNow(Date.now());
  }, [selected, range]);

  // Live monitoring: poll while the tab is visible.
  useEffect(() => {
    const first = setTimeout(() => void refresh().catch(() => {}), 0);
    const t = setInterval(() => document.visibilityState === "visible" && void refresh().catch(() => {}), LIVE_MS);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [refresh]);

  const current = detail && detail.qr.id === selected ? detail : null;
  const groups = [...new Set((list ?? []).map((q) => q.group).filter((g): g is string => !!g))].sort();
  const filtered = (list ?? []).filter((q) => (!group || q.group === group) && `${q.name} ${q.target_url} ${q.group ?? ""}`.toLowerCase().includes(query.toLowerCase()));

  async function toggleActive(qr: Qr) {
    await api(`/api/qr/${qr.id}`, json("PATCH", { active: !qr.active }));
    toast("ok", qr.active ? "QR code paused" : "QR code active", qr.active ? "Scans now show a “paused” page." : "Scans redirect again.");
    refresh();
  }
  async function remove(qr: Qr) {
    const ok = await confirm({
      title: `Delete “${qr.name}”?`,
      body: "Printed copies of this QR code will stop working, and all of its scan history will be deleted. This can't be undone.",
      confirmLabel: "Delete QR code",
      danger: true,
    });
    if (!ok) return;
    await api(`/api/qr/${qr.id}`, { method: "DELETE" });
    toast("ok", "QR code deleted");
    setSelected(null);
    refresh();
  }

  return (
    <div>
      <PageHeader
        title="QR Codes"
        description="Create dynamic QR codes, change where they point at any time, and monitor every scan."
        actions={
          can(ws, "editor") ? (
            <>
              <Button variant="secondary" icon="upload" onClick={() => setBulk(true)}>
                Bulk from CSV
              </Button>
              <Button icon="plus" onClick={() => setEditor({ mode: "create" })}>
                New QR code
              </Button>
            </>
          ) : undefined
        }
      />
      {bulk && <BulkModal onClose={() => setBulk(false)} onDone={(g) => { setBulk(false); setGroup(g); void refresh(); }} />}

      {list === null ? (
        <Card>
          <div className="h-40 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-900" />
        </Card>
      ) : list.length === 0 ? (
        <Card>
          <EmptyState icon="qr" title="No QR codes yet">
            <p>Create a QR code for a flyer, poster, menu or business card — then watch scans arrive in real time.</p>
            <Button className="mt-4" icon="plus" onClick={() => setEditor({ mode: "create" })}>
              Create your first QR code
            </Button>
          </EmptyState>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
          {/* list */}
          <Card padded={false} className="self-start">
            <div className="border-b border-zinc-100 p-3 dark:border-zinc-800">
              <div className="relative">
                <Icon name="search" className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input className={`${inputCls} pl-9`} placeholder="Search QR codes" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              {groups.length > 0 && (
                <div className="mt-2 flex gap-2">
                  <select className={`${inputCls} py-1.5 text-xs`} value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group">
                    <option value="">All groups</option>
                    {groups.map((g) => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                  {group && <ZipButton items={filtered} name={group} />}
                </div>
              )}
            </div>
            <ul className="max-h-[70vh] overflow-auto p-2">
              {filtered.map((q) => (
                <li key={q.id}>
                  <button
                    onClick={() => setSelected(q.id)}
                    className={`flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition ${
                      q.id === selected ? "bg-indigo-50 dark:bg-indigo-500/10" : "hover:bg-zinc-50 dark:hover:bg-zinc-900"
                    }`}
                  >
                    <QrThumb qr={q} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{q.name}</span>
                        {!q.active && <Badge tone="amber">Paused</Badge>}
                      </span>
                      <span className="block truncate text-xs text-zinc-500">
                        {q.type !== "url" && <span className="mr-1 font-medium text-indigo-600 dark:text-indigo-400">{QR_TYPES.find((t) => t.id === q.type)?.label}</span>}
                        {q.type === "url" || q.type === "app" ? q.target_url.replace(/^https?:\/\//, "") : q.group ?? ""}
                      </span>
                      <span className="mt-0.5 block text-xs text-zinc-400 tabular-nums">
                        {nf.format(q.scans ?? 0)} scans · {nf.format(q.scans_7d ?? 0)} this week
                      </span>
                    </span>
                  </button>
                </li>
              ))}
              {filtered.length === 0 && <li className="p-4 text-center text-sm text-zinc-500">No matches</li>}
            </ul>
          </Card>

          {/* detail */}
          <div className="min-w-0 space-y-6">
            {current ? (
              <>
                <QrSummary
                  qr={current.qr}
                  onEdit={() => setEditor({ mode: "edit", qr: current.qr })}
                  onToggle={() => void toggleActive(current.qr)}
                  onDelete={() => void remove(current.qr)}
                />
                <AnalyticsView qr={current.qr} a={current.analytics} range={range} setRange={setRange} now={now} />
              </>
            ) : (
              <Card>
                <div className="h-72 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-900" />
              </Card>
            )}
          </div>
        </div>
      )}

      {editor && (
        <QrEditor
          initial={editor.mode === "edit" ? editor.qr : null}
          onClose={() => setEditor(null)}
          onSaved={(qr) => {
            setEditor(null);
            setSelected(qr.id);
            toast("ok", editor.mode === "edit" ? "QR code updated" : "QR code created", editor.mode === "edit" ? "Printed copies use the new settings immediately." : qr.short_url);
            refresh();
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Pieces */

function QrThumb({ qr }: { qr: Qr }) {
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-lg border border-zinc-200 bg-white dark:border-zinc-800">
      <QrImage text={qr.encoded} design={qr.design} logoHref={qr.logo_url} className={`h-full w-full ${qr.active ? "" : "opacity-40 grayscale"}`} />
    </span>
  );
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="secondary"
      icon={done ? "check" : "copy"}
      onClick={async () => {
        await navigator.clipboard.writeText(text).catch(() => {});
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "Copied" : label}
    </Button>
  );
}

function QrSummary({ qr, onEdit, onToggle, onDelete }: { qr: Qr; onEdit: () => void; onToggle: () => void; onDelete: () => void }) {
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          {qr.name}
          <Badge tone={qr.active ? "green" : "amber"} dot>
            {qr.active ? "Active" : "Paused"}
          </Badge>
        </span>
      }
      description={`Created ${fmtDate(qr.created_at)}`}
      actions={
        <>
          <Button variant="secondary" icon="edit" onClick={onEdit}>
            Edit
          </Button>
          <Button variant="secondary" icon={qr.active ? "pause" : "play"} onClick={onToggle}>
            {qr.active ? "Pause" : "Activate"}
          </Button>
          <Button variant="ghost" icon="trash" onClick={onDelete} aria-label="Delete QR code" className="text-rose-600 dark:text-rose-400" />
        </>
      }
    >
      <div className="flex flex-col gap-6 sm:flex-row">
        <div className="shrink-0 self-center sm:self-start">
          <div className="grid h-48 w-48 place-items-center overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800">
            <QrImage
              text={qr.encoded}
              design={qr.design}
              logoHref={qr.logo_url}
              title={`QR code for ${qr.name}`}
              className={`h-full w-full ${qr.active ? "" : "opacity-40 grayscale"}`}
            />
          </div>
          <div className="w-48">
            <DownloadControls key={`${qr.id}-${qr.design.size}`} qr={qr} />
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-4">
          <div>
            <p className="mb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">Short link (encoded in the QR)</p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg bg-zinc-100 px-3 py-2 font-mono text-sm dark:bg-zinc-900">{qr.short_url}</code>
              <CopyButton text={qr.short_url} />
            </div>
          </div>
          {qr.type !== "url" ? (
            <div>
              <p className="mb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">Type</p>
              <p className="text-sm">
                <Badge tone="indigo">{QR_TYPES.find((t) => t.id === qr.type)?.label}</Badge>
                {qr.type === "wifi" && <span className="ml-2 text-xs text-zinc-500">Static — encodes the network directly, so scans aren&apos;t tracked.</span>}
                {qr.type !== "wifi" && (
                  <a href={qr.short_url} target="_blank" rel="noreferrer noopener" className="ml-2 text-xs text-indigo-600 hover:underline dark:text-indigo-400">
                    Preview what scanners see
                  </a>
                )}
              </p>
              {qr.group && <p className="mt-1 text-xs text-zinc-500">Group: {qr.group}</p>}
            </div>
          ) : (
          <div>
            <p className="mb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">Destination</p>
            <a href={qr.target_url} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-full items-center gap-1.5 text-sm text-indigo-600 hover:underline dark:text-indigo-400">
              <Icon name="link" className="h-4 w-4 shrink-0" />
              <span className="truncate">{qr.target_url}</span>
            </a>
            <p className="mt-1 text-xs text-zinc-500">You can change the destination at any time — already-printed codes follow it.</p>
            {qr.utm && <p className="mt-1 text-xs text-zinc-500">UTM: {Object.entries(qr.utm).map(([k, v]) => `utm_${k}=${v}`).join(" · ")}</p>}
          </div>
          )}
          {isLocalUrl(qr.short_url) && (
            <Callout tone="amber">
              This short link points to <b>{new URL(qr.short_url).host}</b>, which phones can&apos;t open. Set <code>APP_URL</code> to your public address
              (e.g. <code>https://mail.example.com</code>) before printing — the QR image updates automatically.
            </Callout>
          )}
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ Analytics */

function AnalyticsView({ qr, a, range, setRange, now }: { qr: Qr; a: Analytics; range: Range; setRange: (r: Range) => void; now: number }) {
  const today = a.daily.at(-1)?.scans ?? 0;
  const rangeLabel = RANGES.find((r) => r.key === range)!.label.toLowerCase();
  const reportBase = `/api/qr/${qr.id}/report?range=${range}&tz=${encodeURIComponent(TZ)}`;

  return (
    <>
      {/* filters: one row above the charts */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900" role="tablist" aria-label="Time range">
          {RANGES.map((r) => (
            <button
              key={r.key}
              role="tab"
              aria-selected={range === r.key}
              onClick={() => setRange(r.key)}
              className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                range === r.key ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-white" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-2 text-xs text-zinc-500">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            Live · updates every {LIVE_MS / 1000}s
          </span>
          <ReportMenu base={reportBase} rangeLabel={rangeLabel} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={`Scans · ${rangeLabel}`} value={nf.format(a.total)} icon="qr" />
        <Stat label="Unique visitors" value={nf.format(a.unique)} icon="user" sub={a.total ? `${(a.total / Math.max(a.unique, 1)).toFixed(1)} scans per visitor` : undefined} />
        <Stat label="Today" value={nf.format(today)} icon="clock" />
        <Stat label="Last scan" value={ago(a.last_scan, now)} icon="bolt" sub={a.last_scan ? fmtDate(a.last_scan) : undefined} />
      </div>

      <Card title="Scans over time" description={a.total ? `${nf.format(a.total)} scans by ${nf.format(a.unique)} visitors` : "No scans in this range yet"}>
        {a.total === 0 ? (
          <EmptyState icon="chart" title="Waiting for the first scan">
            Scan the code with your phone to test it — the scan shows up here within a few seconds.
          </EmptyState>
        ) : (
          <BarChart
            data={a.daily.map((d) => ({ key: d.date, value: d.scans, label: fmtDay(d.date), tip: [fmtDay(d.date, true), `${nf.format(d.scans)} scans`, `${nf.format(d.unique)} unique visitors`] }))}
            ariaLabel="Daily scans"
            height={200}
          />
        )}
      </Card>

      {a.total > 0 && (
        <>
          <Card
            title={
              <span className="flex items-center gap-2">
                <Icon name="globe" className="h-4 w-4 text-zinc-400" />
                Scan map
              </span>
            }
            description="Approximate locations from visitors' IP addresses — each bubble is a city or region centre, not an exact position."
          >
            <Suspense fallback={<div className="aspect-[2/1] w-full animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-900" />}>
              <ScanMap data={a.map} total={a.total} />
            </Suspense>
          </Card>

          <div className="grid gap-6 md:grid-cols-2">
            <Breakdown title="Devices" icon="phone" rows={a.device} total={a.total} />
            <Breakdown title="Operating systems" icon="monitor" rows={a.os} total={a.total} />
            <Breakdown title="Browsers & apps" icon="globe" rows={a.browser} total={a.total} />
            <LocationBreakdown a={a} />
            <Breakdown title="Referrers" icon="link" rows={a.referrer} total={a.total} note="Camera scans usually arrive as “Direct”." />
            <Breakdown title="Languages" icon="globe" rows={a.language} total={a.total} />
          </div>

          <Card title="Time of day" description={`Scans by hour in your time zone (${TZ})`}>
            <BarChart
              data={a.hourly.map((v, h) => ({
                key: String(h),
                value: v,
                label: h % 6 === 0 ? hourLabel(h) : "",
                tip: [`${hourLabel(h)} – ${hourLabel((h + 1) % 24)}`, `${nf.format(v)} scans`],
              }))}
              ariaLabel="Scans by hour of day"
              height={140}
              everyLabel
            />
          </Card>

          <Card title="Recent scans" description="Newest first · updates live" padded={false}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="text-xs text-zinc-500">
                  <tr className="border-b border-zinc-100 dark:border-zinc-800">
                    <th className="px-5 py-2.5 font-medium">Time</th>
                    <th className="px-3 py-2.5 font-medium">Device</th>
                    <th className="px-3 py-2.5 font-medium">OS</th>
                    <th className="px-3 py-2.5 font-medium">Browser</th>
                    <th className="px-3 py-2.5 font-medium">Location</th>
                    <th className="px-5 py-2.5 font-medium">Visitor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                  {a.recent.map((s, i) => (
                    <tr key={`${s.at}-${i}`} className="hover:bg-zinc-50/60 dark:hover:bg-zinc-900/40">
                      <td className="px-5 py-2.5 whitespace-nowrap">
                        <span className="tabular-nums">{fmtDate(s.at)}</span>
                        <span className="ml-2 text-xs text-zinc-400">{ago(s.at, now)}</span>
                      </td>
                      <td className="px-3 py-2.5">{s.device}</td>
                      <td className="px-3 py-2.5">{s.os}</td>
                      <td className="px-3 py-2.5">{s.browser}</td>
                      <td className="max-w-56 truncate px-3 py-2.5" title={placeLabel(s.country, s.region, s.city)}>
                        {placeLabel(s.country, s.region, s.city)}
                      </td>
                      <td className="px-5 py-2.5">{s.new_visitor ? <Badge tone="indigo">New</Badge> : <Badge>Returning</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {a.bots > 0 && (
        <p className="text-xs text-zinc-500">
          {nf.format(a.bots)} bot / link-preview hit{a.bots === 1 ? " was" : "s were"} excluded from these numbers.
        </p>
      )}
    </>
  );
}

const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric" });

function Stat({ label, value, icon, sub }: { label: string; value: string; icon: IconName; sub?: string }) {
  return (
    <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-zinc-500">{label}</p>
        <span className="rounded-lg bg-indigo-50 p-1.5 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-300">
          <Icon name={icon} className="h-3.5 w-3.5" />
        </span>
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 truncate text-xs text-zinc-500">{sub}</p>}
    </div>
  );
}

/** Single-series column chart: one hue, 4px rounded tops anchored to the baseline, 2px gaps, hover tooltip. */
export function BarChart({
  data,
  ariaLabel,
  height,
  everyLabel,
}: {
  data: { key: string; value: number; label: string; tip: string[] }[];
  ariaLabel: string;
  height: number;
  everyLabel?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  const ticks = niceTicks(max);
  const top = ticks.at(-1)!;
  // Show ~6 x labels at most so they never collide.
  const step = everyLabel ? 1 : Math.max(1, Math.ceil(data.length / 6));
  const wrap = useRef<HTMLDivElement>(null);

  return (
    <div className="flex gap-3" role="img" aria-label={`${ariaLabel}: ${data.map((d) => `${d.tip[0]} ${d.value}`).join(", ")}`}>
      {/* y axis */}
      <div className="relative w-8 shrink-0 text-right text-[11px] text-zinc-400 tabular-nums" style={{ height }}>
        {ticks.map((t) => (
          <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - t / top) * 100}%` }}>
            {nf.format(t)}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div ref={wrap} className="relative" style={{ height }} onMouseLeave={() => setHover(null)}>
          {/* recessive grid */}
          {ticks.map((t) => (
            <div key={t} className={`absolute inset-x-0 border-t ${t === 0 ? "border-zinc-300 dark:border-zinc-700" : "border-dashed border-zinc-100 dark:border-zinc-800/70"}`} style={{ top: `${(1 - t / top) * 100}%` }} />
          ))}
          <div className="absolute inset-0 flex items-end gap-[2px]">
            {data.map((d, i) => (
              <div
                key={d.key}
                className="relative flex h-full min-w-0 flex-1 items-end"
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                tabIndex={0}
                aria-label={`${d.tip.join(", ")}`}
              >
                {hover === i && <div className="absolute inset-0 rounded-t bg-zinc-100/70 dark:bg-zinc-800/50" />}
                <div
                  className={`relative w-full rounded-t-[4px] transition-colors ${hover === null || hover === i ? "bg-indigo-500" : "bg-indigo-500/40"}`}
                  style={{ height: d.value ? `max(2px, ${(d.value / top) * 100}%)` : 0 }}
                />
              </div>
            ))}
          </div>
          {hover !== null && (
            <div
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs whitespace-nowrap shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
              style={{
                left: `clamp(4rem, ${((hover + 0.5) / data.length) * 100}%, calc(100% - 4rem))`,
                top: `calc(${(1 - data[hover].value / top) * 100}% - 8px)`,
              }}
            >
              <p className="font-medium">{data[hover].tip[0]}</p>
              {data[hover].tip.slice(1).map((t) => (
                <p key={t} className="text-zinc-500">
                  {t}
                </p>
              ))}
            </div>
          )}
        </div>
        {/* x labels */}
        <div className="mt-2 flex gap-[2px] text-[11px] text-zinc-400">
          {data.map((d, i) => (
            <span key={d.key} className="min-w-0 flex-1 overflow-visible text-center whitespace-nowrap">
              {(i % step === 0 || everyLabel) && d.label ? d.label : ""}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function niceTicks(max: number): number[] {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const stepUnit = [1, 2, 5, 10].find((m) => m * mag >= raw)! * mag;
  const step = Math.max(1, Math.round(stepUnit));
  const out = [];
  for (let v = 0; v <= max + step - 1; v += step) {
    out.push(v);
    if (v >= max) break;
  }
  return out;
}

/** "Pune, Maharashtra, India" — skipping unknown parts; "Unknown" if nothing is known. */
function placeLabel(country: string, region?: string, city?: string) {
  const parts = [city, region].filter((p): p is string => !!p && p !== "Unknown");
  if (country !== "Unknown") parts.push(countryName(country));
  return parts.join(", ") || "Unknown";
}

type LocationLevel = "country" | "region" | "city";
function LocationBreakdown({ a }: { a: Analytics }) {
  const [level, setLevel] = useState<LocationLevel>("country");
  const rows: Bucket[] =
    level === "country"
      ? a.country.map((c) => ({ key: countryName(c.key), count: c.count }))
      : level === "region"
        ? a.region.map((r) => ({
            key: r.key === "Unknown" ? (r.country === "Unknown" ? "Unknown" : `Unknown region · ${countryName(r.country)}`) : placeLabel(r.country, r.key),
            count: r.count,
          }))
        : a.city.map((c) => ({
            key: c.key === "Unknown" ? (c.country === "Unknown" ? "Unknown" : `Unknown city · ${placeLabel(c.country, c.region)}`) : placeLabel(c.country, c.region, c.key),
            count: c.count,
          }));
  return (
    <Breakdown
      title="Locations"
      icon="globe"
      rows={rows}
      total={a.total}
      note="From the visitor's IP address (GeoLite2 data by MaxMind). Cities are approximate — often the nearest metro area of the mobile network. “Unknown” = private network or no match."
      actions={
        <div className="flex gap-0.5 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-900" role="tablist" aria-label="Location level">
          {(["country", "region", "city"] as const).map((l) => (
            <button
              key={l}
              role="tab"
              aria-selected={level === l}
              onClick={() => setLevel(l)}
              className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize transition ${
                level === l ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-white" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              }`}
            >
              {l}
            </button>
          ))}
        </div>
      }
    />
  );
}

export function Breakdown({
  title,
  icon,
  rows,
  total,
  note,
  actions,
}: {
  title: string;
  icon: IconName;
  rows: Bucket[];
  total: number;
  note?: string;
  actions?: ReactNode;
}) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <Card
      actions={actions}
      title={
        <span className="flex items-center gap-2">
          <Icon name={icon} className="h-4 w-4 text-zinc-400" />
          {title}
        </span>
      }
    >
      <ul className="space-y-3">
        {rows.map((r) => {
          const pct = (r.count / total) * 100;
          return (
            <li key={r.key} className="group" title={`${r.key}: ${nf.format(r.count)} scans (${pct.toFixed(1)}%)`}>
              <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate">{r.key}</span>
                <span className="shrink-0 text-zinc-500 tabular-nums">
                  {nf.format(r.count)} <span className="ml-1 inline-block w-11 text-right text-xs text-zinc-400">{pct < 1 && pct > 0 ? "<1" : Math.round(pct)}%</span>
                </span>
              </div>
              <div className="h-2 rounded-r-[4px] bg-zinc-100 dark:bg-zinc-800/70">
                <div className="h-full rounded-r-[4px] bg-indigo-500 transition-[width] group-hover:bg-indigo-600" style={{ width: `${(r.count / max) * 100}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
      {note && <p className="mt-4 text-xs text-zinc-500">{note}</p>}
    </Card>
  );
}

function ReportMenu({ base, rangeLabel }: { base: string; rangeLabel: string }) {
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

  const items: { label: string; hint: ReactNode; href: string }[] = useMemo(
    () => [
      { label: `Scans · ${rangeLabel}`, hint: "Summary + one row per scan", href: base },
      { label: "All-time scans", hint: "Full scan history", href: base.replace(/range=[^&]+/, "range=all") },
      { label: "Including bots", hint: "Adds link-preview & crawler hits", href: `${base}&bots=1` },
    ],
    [base, rangeLabel],
  );

  return (
    <div ref={ref} className="relative">
      <Button variant="secondary" icon="download" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        Report
        <Icon name="chevronDown" className={`h-3.5 w-3.5 transition ${open ? "rotate-180" : ""}`} />
      </Button>
      {open && (
        <div role="menu" className="animate-pop-in absolute right-0 z-20 mt-2 w-64 overflow-hidden rounded-xl border border-zinc-200 bg-white p-1 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
          {items.map((it) => (
            <a
              key={it.label}
              role="menuitem"
              href={it.href}
              download
              onClick={() => setOpen(false)}
              className="flex flex-col rounded-lg px-3 py-2 text-sm transition hover:bg-zinc-50 dark:hover:bg-zinc-800"
            >
              <span className="font-medium">{it.label}</span>
              <span className="text-xs text-zinc-500">{it.hint}</span>
            </a>
          ))}
          <p className="border-t border-zinc-100 px-3 py-2 text-[11px] text-zinc-400 dark:border-zinc-800">CSV · opens in Excel / Sheets · times in UTC and {TZ}</p>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Bulk */

function ZipButton({ items, name }: { items: Qr[]; name: string }) {
  const { toast } = useUi();
  const [busy, setBusy] = useState<number | null>(null);
  async function run() {
    setBusy(0);
    try {
      const files: { name: string; data: Uint8Array }[] = [];
      const used = new Set<string>();
      for (const [i, q] of items.entries()) {
        let base = q.name.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || `qr-${i + 1}`;
        while (used.has(base)) base += "-1";
        used.add(base);
        files.push({ name: `${base}.png`, data: new Uint8Array(await (await qrPng(q, q.design.size)).arrayBuffer()) });
        setBusy(i + 1);
      }
      const url = URL.createObjectURL(zip(files));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${name.replace(/[^\w\-]+/g, "-")}-qr-codes.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      toast("err", "ZIP failed", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <Button variant="secondary" icon="download" className="shrink-0 px-2.5 py-1 text-xs" loading={busy !== null} onClick={() => void run()}>
      {busy !== null ? `${busy}/${items.length}` : "ZIP"}
    </Button>
  );
}

function BulkModal({ onClose, onDone }: { onClose: () => void; onDone: (group: string) => void }) {
  const { toast } = useUi();
  const [file, setFile] = useState<File | null>(null);
  const [group, setGroup] = useState("");
  const [dots, setDots] = useState<(typeof DOT_STYLES)[number]>("square");
  const [fg, setFg] = useState("#18181b");
  const [size, setSize] = useState(1024);
  const [result, setResult] = useState<{ group: string; created: Qr[]; errors: { row: number; error: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  async function run() {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("group", group);
      fd.append("design", JSON.stringify({ ...withDefaults({ dots, fg, size }) }));
      const r = await fetch("/api/qr/bulk", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok && !j.created?.length) throw new Error(j.error ?? (j.errors?.[0] ? `Row ${j.errors[0].row}: ${j.errors[0].error}` : "Failed"));
      setResult(j);
    } catch (e) {
      toast("err", "Bulk create failed", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      size="lg"
      onClose={result ? () => onDone(result.group) : onClose}
      title="Create QR codes from a CSV"
      footer={
        result ? (
          <>
            <ZipButton items={result.created} name={result.group} />
            <Button onClick={() => onDone(result.group)}>Done</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button icon="qr" loading={busy} disabled={!file} onClick={() => void run()}>Create codes</Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3">
          <Callout tone="green">
            Created {result.created.length} QR code{result.created.length === 1 ? "" : "s"} in group “{result.group}”. Download them all as PNGs below, or individually from the list.
          </Callout>
          {result.errors.length > 0 && (
            <Callout tone="amber">
              {result.errors.length} row(s) skipped: {result.errors.slice(0, 5).map((e) => `row ${e.row} (${e.error})`).join(", ")}
              {result.errors.length > 5 ? "…" : ""}
            </Callout>
          )}
          <div className="grid max-h-64 grid-cols-4 gap-2 overflow-auto sm:grid-cols-6">
            {result.created.slice(0, 48).map((q) => (
              <div key={q.id} className="rounded-lg border border-zinc-200 p-1 dark:border-zinc-800" title={q.name}>
                <QrImage text={q.encoded} design={q.design} logoHref={null} className="h-full w-full" />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <Field label="CSV file" hint="Columns: name, url — one QR code per row (up to 1,000). Each is a normal dynamic code you can edit later.">
            <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-indigo-700" />
          </Field>
          <Field label="Group name" hint="Used to filter, report on and download this batch together.">
            <input className={inputCls} value={group} onChange={(e) => setGroup(e.target.value)} placeholder="Table cards — Nov 2026" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Dot style">
              <select className={inputCls} value={dots} onChange={(e) => setDots(e.target.value as typeof dots)}>
                {DOT_STYLES.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </Field>
            <Field label="Color">
              <input type="color" value={fg} onChange={(e) => setFg(e.target.value)} className="h-9 w-full cursor-pointer rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-zinc-800" />
            </Field>
            <Field label="PNG size">
              <select className={inputCls} value={size} onChange={(e) => setSize(Number(e.target.value))}>
                {SIZES.map((s) => (
                  <option key={s} value={s}>{s} px</option>
                ))}
              </select>
            </Field>
          </div>
        </div>
      )}
    </Modal>
  );
}
