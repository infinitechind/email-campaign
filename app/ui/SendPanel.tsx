"use client";

import Papa from "papaparse";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { placeholders, render } from "@/lib/render";
import { api, Badge, Button, Callout, Card, EmailPreview, Field, Icon, inputCls, PageHeader, useUi } from "./common";
import type { Template } from "./TemplatesPanel";
import SendTestEmail from "./SendTestEmail";
import { useWorkspace } from "./workspace";

type Parsed = { fields: string[]; rows: Record<string, string>[] };
type ListInfo = { id: string; name: string; count: number };
type ContactRow = { email: string; fields: Record<string, string> };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TZ = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";

/** "2026-11-06T09:00" in the browser's local time, one hour from now rounded to 15 minutes. */
function defaultSchedule() {
  const d = new Date(Date.now() + 3600e3);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function SendPanel({
  smtpReady,
  onQueued,
  onGo,
}: {
  smtpReady: boolean;
  onQueued: (campaignId: string) => void;
  onGo: (tab: "smtp" | "templates" | "contacts" | "settings") => void;
}) {
  const { toast, confirm } = useUi();
  const ws = useWorkspace();
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [replyTo, setReplyTo] = useState("");

  // Recipients
  const [source, setSource] = useState<"csv" | "list">("csv");
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [lists, setLists] = useState<ListInfo[] | null>(null);
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);
  const [listId, setListId] = useState("");
  const [tag, setTag] = useState("");
  const [listPreview, setListPreview] = useState<{ total: number; rows: ContactRow[] } | null>(null);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [drag, setDrag] = useState(false);

  // Options
  const [scheduleOn, setScheduleOn] = useState(false);
  const [scheduleAt, setScheduleAt] = useState(""); // filled when scheduling is switched on (no clock reads during prerender)
  const [trackOpens, setTrackOpens] = useState(true);
  const [trackClicks, setTrackClicks] = useState(true);
  const [utmOn, setUtmOn] = useState(false);
  const [utm, setUtm] = useState({ source: "newsletter", medium: "email", campaign: "" });
  const [abOn, setAbOn] = useState(false);
  const [abSubjects, setAbSubjects] = useState<string[]>(["", ""]);
  const [abPercent, setAbPercent] = useState(20);
  const [abWait, setAbWait] = useState(120);
  const [abMetric, setAbMetric] = useState<"opens" | "clicks">("opens");
  const [qrTarget, setQrTarget] = useState("");
  const [qrFg, setQrFg] = useState("#000000");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0); // ticks so "schedule must be in the future" stays honest (0 until mounted)
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    api<Template[]>("/api/templates").then((t) => {
      setTemplates(t);
      if (t[0]) setTemplateId(t[0].id);
    });
    api<{ lists: ListInfo[] }>("/api/lists").then((r) => setLists(r.lists), () => setLists([]));
    api<{ tag: string; count: number }[]>("/api/contacts/tags").then(setTags, () => {});
  }, []);

  // Preview rows for a saved list / tag.
  useEffect(() => {
    if (source !== "list" || (!listId && !tag)) return;
    let live = true;
    const q = new URLSearchParams({ ...(listId && { list: listId }), ...(tag && { tag }) });
    api<{ total: number; rows: ContactRow[] }>(`/api/contacts?${q}`).then((r) => {
      if (live) {
        setListPreview(r);
        setPreviewIdx(0);
      }
    });
    return () => {
      live = false;
    };
  }, [source, listId, tag]);

  function onFile(f: File | null) {
    setFile(f);
    setParsed(null);
    setPreviewIdx(0);
    if (!f) return;
    Papa.parse<Record<string, string>>(f, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim(),
      complete: (r) => setParsed({ fields: r.meta.fields ?? [], rows: r.data }),
    });
  }

  const tpl = templates?.find((t) => t.id === templateId);
  const usesQr = !!tpl && /\{\{\s*qr(_url)?\s*\}\}/i.test(tpl.body);
  const emailKey = source === "csv" ? parsed?.fields.find((f) => f.toLowerCase() === "email") : "email";

  const csvStats = useMemo(() => {
    if (!parsed || !emailKey) return null;
    const seen = new Set<string>();
    let invalid = 0,
      dupes = 0;
    for (const r of parsed.rows) {
      const e = (r[emailKey] ?? "").trim().toLowerCase();
      if (!EMAIL_RE.test(e)) invalid++;
      else if (seen.has(e)) dupes++;
      else seen.add(e);
    }
    return { valid: seen.size, invalid, dupes };
  }, [parsed, emailKey]);

  const recipients = source === "csv" ? (csvStats?.valid ?? 0) : (listPreview?.total ?? 0);
  const rows: Record<string, string>[] = useMemo(
    () => (source === "csv" ? (parsed?.rows ?? []) : (listPreview?.rows ?? []).map((c) => ({ ...c.fields, email: c.email }))),
    [source, parsed, listPreview],
  );
  const fields = useMemo(() => (source === "csv" ? (parsed?.fields ?? []) : [...new Set(["email", ...rows.flatMap((r) => Object.keys(r))])]), [source, parsed, rows]);
  const row = rows[previewIdx];

  const missingVars = useMemo(() => {
    if (!tpl || !rows.length) return [];
    const have = new Set([...fields.map((f) => f.toLowerCase()), "unsubscribe_url", "qr", "qr_url"]);
    return placeholders(tpl.subject, tpl.body).filter((v) => !have.has(v.toLowerCase()));
  }, [tpl, rows.length, fields]);

  const replyToValid = !replyTo.trim() || replyTo.split(",").every((a) => EMAIL_RE.test(a.trim()));
  const abValid = !abOn || abSubjects.filter((s) => s.trim()).length >= 2;
  const qrValid = !usesQr || !!qrTarget.trim();
  const scheduleDate = scheduleOn ? new Date(scheduleAt) : null;
  const scheduleValid = !scheduleOn || (!!scheduleDate && !Number.isNaN(scheduleDate.getTime()) && scheduleDate.getTime() > now);
  const ready = !!tpl && recipients > 0 && replyToValid && abValid && qrValid && scheduleValid;
  const previewSubject = tpl ? (abOn && abSubjects[0].trim() ? abSubjects[0] : tpl.subject) : "";

  async function send() {
    if (!tpl || !ready) return;
    const ok = await confirm({
      title: scheduleOn ? `Schedule ${recipients.toLocaleString()} emails?` : `Send ${recipients.toLocaleString()} emails?`,
      confirmLabel: scheduleOn ? "Schedule" : "Start sending",
      body: (
        <div className="space-y-3">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-xl bg-zinc-50 p-3 dark:bg-zinc-900">
            <dt className="text-zinc-500">Template</dt>
            <dd className="font-medium">{tpl.name}</dd>
            <dt className="text-zinc-500">Recipients</dt>
            <dd className="font-medium">
              {recipients.toLocaleString()} {source === "list" && <span className="font-normal text-zinc-500">from {lists?.find((l) => l.id === listId)?.name ?? `tag “${tag}”`}</span>}
            </dd>
            <dt className="text-zinc-500">When</dt>
            <dd className="font-medium">{scheduleDate ? scheduleDate.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Now"}</dd>
            <dt className="text-zinc-500">Tracking</dt>
            <dd>{[trackOpens && "opens", trackClicks && "clicks"].filter(Boolean).join(" + ") || "off"}</dd>
            {abOn && (
              <>
                <dt className="text-zinc-500">A/B test</dt>
                <dd>
                  {abSubjects.filter((s) => s.trim()).length} subjects · {abPercent}% test · winner by {abMetric} after {abWait >= 60 ? `${abWait / 60} h` : `${abWait} min`}
                </dd>
              </>
            )}
          </dl>
          <p>People on your do-not-email list are skipped automatically, and every email gets an unsubscribe link.</p>
        </div>
      ),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const fd = new FormData();
      if (source === "csv" && file) fd.append("file", file);
      if (source === "list") {
        if (listId) fd.append("listId", listId);
        if (tag) fd.append("tag", tag);
      }
      fd.append("templateId", tpl.id);
      fd.append("name", name);
      fd.append("replyTo", replyTo.trim());
      fd.append("trackOpens", String(trackOpens));
      fd.append("trackClicks", String(trackClicks));
      if (scheduleDate) {
        fd.append("scheduledAt", scheduleDate.toISOString());
        fd.append("timeZone", TZ);
      }
      if (utmOn) fd.append("utm", JSON.stringify(utm));
      if (abOn) fd.append("ab", JSON.stringify({ subjects: abSubjects.filter((s) => s.trim()), testPercent: abPercent, waitMinutes: abWait, metric: abMetric }));
      if (usesQr) fd.append("qr", JSON.stringify({ targetUrl: qrTarget, fg: qrFg, bg: "#ffffff" }));
      const r = await api<{ id: string; queued: number; skipped: number; invalid: string[]; limitWarning: string | null; scheduledAt: string | null }>("/api/campaigns", { method: "POST", body: fd });
      const notes = [r.skipped && `${r.skipped} on the do-not-email list skipped`, r.invalid.length && `${r.invalid.length} invalid address(es) skipped`].filter(Boolean).join(" · ");
      toast("ok", r.scheduledAt ? `${r.queued.toLocaleString()} emails scheduled` : `${r.queued.toLocaleString()} emails queued`, notes || undefined);
      if (r.limitWarning) toast("info", "Plan limit", r.limitWarning);
      onQueued(r.id);
    } catch (err) {
      toast("err", "Could not start campaign", (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const abAllowed = ws?.plan.features.abTesting ?? true;

  return (
    <>
      <PageHeader title="New Campaign" description="Choose a template, pick recipients, set options and send." />

      {!smtpReady && (
        <div className="mb-6">
          <Callout tone="amber">
            SMTP isn&apos;t configured yet — emails will wait in the queue until you{" "}
            <button className="font-medium underline" onClick={() => onGo("smtp")}>
              add SMTP settings
            </button>
            .
          </Callout>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Step n={1} title="Choose a template" done={!!tpl}>
            {templates && templates.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-sm dark:border-zinc-700">
                <p className="text-zinc-500">You don&apos;t have any templates yet.</p>
                <Button variant="secondary" icon="plus" className="mt-3" onClick={() => onGo("templates")}>
                  Create a template
                </Button>
              </div>
            ) : (
              <div className="grid max-h-64 gap-2 overflow-auto sm:grid-cols-2">
                {templates?.map((t) => {
                  const active = t.id === templateId;
                  return (
                    <button
                      key={t.id}
                      onClick={() => setTemplateId(t.id)}
                      className={`flex items-start gap-3 rounded-xl border p-3 text-left transition ${
                        active
                          ? "border-indigo-500 bg-indigo-50/60 ring-4 ring-indigo-500/10 dark:bg-indigo-500/10"
                          : "border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
                      }`}
                    >
                      <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border ${active ? "border-indigo-600 bg-indigo-600 text-white" : "border-zinc-300 dark:border-zinc-600"}`}>
                        {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{t.name}</span>
                        <span className="block truncate text-xs text-zinc-500">{t.subject}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Step>

          <Step n={2} title="Recipients" done={recipients > 0}>
            <Segmented
              value={source}
              onChange={(v) => {
                setSource(v);
                setPreviewIdx(0);
              }}
              options={[
                { value: "csv", label: "Upload CSV" },
                { value: "list", label: "Saved contacts" },
              ]}
            />
            <div className="mt-4">
              {source === "csv" ? (
                !file ? (
                  <label
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDrag(true);
                    }}
                    onDragLeave={() => setDrag(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDrag(false);
                      onFile(e.dataTransfer.files[0] ?? null);
                    }}
                    className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition ${
                      drag ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-500/10" : "border-zinc-300 hover:border-indigo-400 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
                    }`}
                  >
                    <span className="mb-3 rounded-xl bg-indigo-100 p-2.5 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                      <Icon name="upload" className="h-5 w-5" />
                    </span>
                    <span className="text-sm font-medium">
                      Drop your CSV here or <span className="text-indigo-600 dark:text-indigo-400">browse</span>
                    </span>
                    <span className="mt-1 text-xs text-zinc-500">Needs an “email” column. Other columns fill {"{{placeholders}}"}.</span>
                    <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
                  </label>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                      <span className="rounded-lg bg-emerald-100 p-2 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                        <Icon name="file" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{file.name}</p>
                        <p className="text-xs text-zinc-500">
                          {(file.size / 1024).toFixed(1)} KB · {parsed?.rows.length ?? "…"} rows
                        </p>
                      </div>
                      <Button variant="ghost" icon="x" onClick={() => onFile(null)} aria-label="Remove file" />
                    </div>
                    {parsed && !emailKey && <Callout tone="red">No “email” column found. Columns: {parsed.fields.join(", ") || "none"}.</Callout>}
                    {csvStats && (
                      <div className="grid grid-cols-3 gap-2">
                        <Stat label="Will send" value={csvStats.valid} tone="text-emerald-600" />
                        <Stat label="Invalid" value={csvStats.invalid} tone={csvStats.invalid ? "text-rose-600" : ""} />
                        <Stat label="Duplicates" value={csvStats.dupes} tone={csvStats.dupes ? "text-amber-600" : ""} />
                      </div>
                    )}
                  </div>
                )
              ) : lists && lists.length === 0 && tags.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-sm dark:border-zinc-700">
                  <p className="text-zinc-500">No saved contacts yet.</p>
                  <Button variant="secondary" icon="plus" className="mt-3" onClick={() => onGo("contacts")}>
                    Import contacts
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="List">
                      <select className={inputCls} value={listId} onChange={(e) => setListId(e.target.value)}>
                        <option value="">{tag ? "Any list" : "Choose a list…"}</option>
                        {lists?.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name} ({l.count.toLocaleString()})
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Tag (optional)">
                      <select className={inputCls} value={tag} onChange={(e) => setTag(e.target.value)}>
                        <option value="">Any tag</option>
                        {tags.map((t) => (
                          <option key={t.tag} value={t.tag}>
                            {t.tag} ({t.count.toLocaleString()})
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  {(listId || tag) && listPreview && (
                    <div className="grid grid-cols-2 gap-2">
                      <Stat label="Contacts" value={listPreview.total} tone="text-emerald-600" />
                      <div className="rounded-xl bg-zinc-50 px-3 py-2.5 text-xs text-zinc-500 dark:bg-zinc-900">Unsubscribed and bounced contacts are skipped when sending.</div>
                    </div>
                  )}
                </div>
              )}

              {missingVars.length > 0 && (
                <div className="mt-3">
                  <Callout tone="amber">
                    Template uses {missingVars.map((v) => `{{${v}}}`).join(", ")} but the recipients have no matching field — it will be left as-is.
                  </Callout>
                </div>
              )}
              {rows.length > 0 && (
                <div className="mt-3 overflow-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900">
                      <tr>
                        {fields.slice(0, 6).map((f) => (
                          <th key={f} className="px-3 py-2 font-medium whitespace-nowrap">
                            {f}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, 5).map((r, i) => (
                        <tr
                          key={i}
                          onClick={() => setPreviewIdx(i)}
                          className={`cursor-pointer border-t border-zinc-100 dark:border-zinc-800 ${i === previewIdx ? "bg-indigo-50/60 dark:bg-indigo-500/10" : "hover:bg-zinc-50 dark:hover:bg-zinc-900"}`}
                        >
                          {fields.slice(0, 6).map((f) => (
                            <td key={f} className="max-w-[180px] truncate px-3 py-2">
                              {r[f]}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </Step>

          <Step n={3} title="Options" done={false}>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
              <Option
                title="Schedule"
                hint={scheduleOn ? `Sends at the chosen time (${TZ})` : "Send immediately"}
                on={scheduleOn}
                onToggle={(on) => {
                  if (on && !scheduleAt) setScheduleAt(defaultSchedule());
                  setScheduleOn(on);
                }}
              >
                <input type="datetime-local" className={inputCls} value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)} />
                {!scheduleValid && <p className="mt-1 text-xs text-rose-600">Pick a time in the future.</p>}
              </Option>
              <Option title="Tracking" hint="See who opens and clicks — links go through a short redirect" on={trackOpens || trackClicks}>
                <div className="flex flex-wrap gap-4 text-sm">
                  <Check label="Track opens" checked={trackOpens} onChange={setTrackOpens} />
                  <Check label="Track link clicks" checked={trackClicks} onChange={setTrackClicks} />
                </div>
                <p className="mt-2 text-xs text-zinc-500">Open rates are estimates: some apps (e.g. Apple Mail) load images automatically, others block them.</p>
              </Option>
              <Option title="UTM tags" hint="Adds utm_* parameters to every link for Google Analytics" on={utmOn} onToggle={setUtmOn}>
                <div className="grid gap-2 sm:grid-cols-3">
                  {(["source", "medium", "campaign"] as const).map((k) => (
                    <Field key={k} label={`utm_${k}`}>
                      <input className={inputCls} value={utm[k]} onChange={(e) => setUtm((u) => ({ ...u, [k]: e.target.value }))} placeholder={k === "campaign" ? "november-sale" : ""} />
                    </Field>
                  ))}
                </div>
              </Option>
              <Option
                title="A/B test subject lines"
                hint={abAllowed ? "Send variants to a sample, then the winner to everyone else" : "Available on Pro and Business"}
                on={abOn}
                onToggle={abAllowed ? setAbOn : () => onGo("settings")}
                badge={!abAllowed ? <Badge tone="indigo">Upgrade</Badge> : undefined}
              >
                <div className="space-y-2">
                  {abSubjects.map((s, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-zinc-100 text-xs font-semibold dark:bg-zinc-800">{String.fromCharCode(65 + i)}</span>
                      <input className={inputCls} value={s} placeholder={i === 0 ? tpl?.subject : "Another subject line"} onChange={(e) => setAbSubjects((a) => a.map((x, j) => (j === i ? e.target.value : x)))} />
                      {i >= 2 && <Button variant="ghost" icon="x" aria-label="Remove variant" onClick={() => setAbSubjects((a) => a.filter((_, j) => j !== i))} />}
                    </div>
                  ))}
                  {abSubjects.length < 4 && (
                    <Button variant="ghost" icon="plus" className="text-xs" onClick={() => setAbSubjects((a) => [...a, ""])}>
                      Add variant
                    </Button>
                  )}
                  <div className="grid gap-2 sm:grid-cols-3">
                    <Field label={`Test sample: ${abPercent}%`}>
                      <input type="range" min={10} max={50} step={5} value={abPercent} onChange={(e) => setAbPercent(Number(e.target.value))} className="w-full accent-indigo-600" />
                    </Field>
                    <Field label="Pick winner after">
                      <select className={inputCls} value={abWait} onChange={(e) => setAbWait(Number(e.target.value))}>
                        {[30, 60, 120, 240, 720, 1440].map((m) => (
                          <option key={m} value={m}>
                            {m >= 60 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} minutes`}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Winner by">
                      <select className={inputCls} value={abMetric} onChange={(e) => setAbMetric(e.target.value as "opens" | "clicks")}>
                        <option value="opens">Open rate</option>
                        <option value="clicks">Click rate</option>
                      </select>
                    </Field>
                  </div>
                  {!abValid && <p className="text-xs text-rose-600">Enter at least two subject lines.</p>}
                </div>
              </Option>
              {usesQr && (
                <Option title="Personal QR code" hint="This template uses {{qr}} — each recipient gets their own trackable QR code" on>
                  <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                    <Field label="QR destination for each recipient" hint="Use placeholders, e.g. https://tickets.example.com/t/{{id}}">
                      <input className={inputCls} value={qrTarget} onChange={(e) => setQrTarget(e.target.value)} placeholder="https://example.com/ticket/{{id}}" />
                    </Field>
                    <Field label="Color">
                      <input type="color" value={qrFg} onChange={(e) => setQrFg(e.target.value)} className="h-9 w-12 cursor-pointer rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-zinc-800" />
                    </Field>
                  </div>
                </Option>
              )}
            </div>
          </Step>

          <Step n={4} title="Review & send" done={false} last>
            <div className="space-y-4">
              <Field label="Campaign name (optional)">
                <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder={tpl ? `${tpl.name} – ${new Date().toLocaleDateString()}` : "November newsletter"} />
              </Field>
              <Field
                label="Reply-To (optional)"
                hint={replyToValid ? "Where replies go. Leave blank to use the sender address." : <span className="text-rose-600">Enter a valid email address (or comma-separated addresses).</span>}
              >
                <input className={`${inputCls} ${replyToValid ? "" : "border-rose-400"}`} inputMode="email" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} placeholder="support@acme.com" />
              </Field>
              <Button onClick={send} loading={busy} icon={scheduleOn ? "clock" : "send"} disabled={!ready || ws?.role === "viewer"} className="w-full py-2.5">
                {recipients ? `${scheduleOn ? "Schedule for" : "Send to"} ${recipients.toLocaleString()} recipients` : "Send campaign"}
              </Button>
            </div>
          </Step>
        </div>

        <div className="xl:sticky xl:top-10 xl:self-start">
          <Card
            title="Preview"
            description={row ? `Recipient ${previewIdx + 1} of ${Math.max(rows.length, recipients).toLocaleString()}` : "Add recipients to preview real data"}
            actions={
              <>
                {tpl && (
                  <SendTestEmail
                    subject={previewSubject}
                    body={tpl.body}
                    data={row ?? {}}
                    dataLabel={row ? `recipient ${previewIdx + 1}${row.email ? ` (${row.email})` : ""}` : "no recipient yet"}
                    replyTo={replyToValid ? replyTo.trim() || undefined : undefined}
                  />
                )}
                {rows.length > 1 ? (
                  <div className="flex items-center gap-1">
                    <Button variant="secondary" icon="chevronLeft" aria-label="Previous" disabled={previewIdx === 0} onClick={() => setPreviewIdx((i) => i - 1)} className="px-2" />
                    <Button variant="secondary" icon="chevronRight" aria-label="Next" disabled={previewIdx >= rows.length - 1} onClick={() => setPreviewIdx((i) => i + 1)} className="px-2" />
                  </div>
                ) : null}
              </>
            }
          >
            {tpl ? (
              <EmailPreview
                replyTo={replyToValid ? replyTo.trim() || undefined : undefined}
                to={row?.[emailKey ?? "email"]}
                subject={render(previewSubject, row ?? {})}
                html={render(tpl.body.replace(/\{\{\s*qr\s*\}\}/gi, '<div style="width:120px;height:120px;border:2px dashed #a1a1aa;border-radius:8px;display:grid;place-items:center;font:12px sans-serif;color:#71717a">QR code</div>'), { ...(row ?? {}), unsubscribe_url: "#unsubscribe", qr_url: "https://…/q/abc123" }, true)}
              />
            ) : (
              <p className="py-10 text-center text-sm text-zinc-500">Select a template to see a preview.</p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

function Step({ n, title, done, last, children }: { n: number; title: string; done: boolean; last?: boolean; children: ReactNode }) {
  return (
    <div className="relative flex gap-4">
      <div className="flex flex-col items-center">
        <span
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-semibold transition ${
            done ? "bg-emerald-500 text-white" : "bg-white text-zinc-600 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700"
          }`}
        >
          {done ? <Icon name="check" className="h-4 w-4" /> : n}
        </span>
        {!last && <span className={`mt-2 w-px flex-1 ${done ? "bg-emerald-300 dark:bg-emerald-800" : "bg-zinc-200 dark:bg-zinc-800"}`} />}
      </div>
      <div className="min-w-0 flex-1 pb-2">
        <h3 className="mb-3 pt-1 text-sm font-semibold">{title}</h3>
        <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">{children}</div>
      </div>
    </div>
  );
}

function Option({ title, hint, on, onToggle, badge, children }: { title: string; hint: string; on: boolean; onToggle?: (v: boolean) => void; badge?: ReactNode; children: ReactNode }) {
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium">
            {title} {badge}
          </p>
          <p className="text-xs text-zinc-500">{hint}</p>
        </div>
        {onToggle && <Switch checked={on} onChange={onToggle} label={title} />}
      </div>
      {on && <div className="mt-3">{children}</div>}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-10 shrink-0 rounded-full transition ${checked ? "bg-indigo-600" : "bg-zinc-300 dark:bg-zinc-700"}`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
      {label}
    </label>
  );
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div className="inline-flex gap-0.5 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${value === o.value ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-white" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-xl bg-zinc-50 px-3 py-2.5 dark:bg-zinc-900">
      <p className={`text-xl font-semibold tabular-nums ${tone}`}>{value.toLocaleString()}</p>
      <p className="text-xs text-zinc-500">{label}</p>
    </div>
  );
}
