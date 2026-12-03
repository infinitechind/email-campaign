"use client";

import { useCallback, useEffect, useState } from "react";
import { api, Badge, Button, Callout, Card, Field, Icon, inputCls, json, PageHeader, type Tone } from "./common";
import SendTestEmail from "./SendTestEmail";
import type { Template } from "./TemplatesPanel";

type Check = { status: "pass" | "warn" | "fail"; title: string; detail: string; record?: string | null };
type DomainResult = { domain: string; checks: Check[]; score: number };
type ContentResult = { score: number; level: "good" | "ok" | "risky"; issues: { weight: number; text: string }[] };

const TONE: Record<Check["status"], Tone> = { pass: "green", warn: "amber", fail: "red" };

export default function DeliverabilityPanel({ onGo }: { onGo: (tab: "smtp") => void }) {
  return (
    <>
      <PageHeader title="Deliverability" description="Make sure your emails land in the inbox, not the spam folder." />
      <div className="grid gap-6 xl:grid-cols-2">
        <DomainCheck onGo={onGo} />
        <ContentCheck />
      </div>
      <Card title="Built in for every campaign" className="mt-6">
        <ul className="grid gap-3 text-sm sm:grid-cols-2">
          {[
            ["One-click unsubscribe", "List-Unsubscribe headers (required by Gmail & Yahoo) plus a footer link."],
            ["Do-not-email list", "Unsubscribes, hard bounces and complaints are never emailed again."],
            ["Steady sending", "One email at a time with your configured delay keeps you under provider limits."],
            ["Bounce handling", "Permanent failures (5xx) are detected; connect your provider under Workspace → Developers for async bounces."],
          ].map(([t, d]) => (
            <li key={t} className="flex gap-3">
              <span className="mt-0.5 rounded-full bg-emerald-100 p-1 text-emerald-600 dark:bg-emerald-500/15">
                <Icon name="check" className="h-3.5 w-3.5" />
              </span>
              <span>
                <span className="font-medium">{t}</span>
                <span className="block text-zinc-500">{d}</span>
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

function DomainCheck({ onGo }: { onGo: (tab: "smtp") => void }) {
  const [domain, setDomain] = useState("");
  const [selector, setSelector] = useState("");
  const [res, setRes] = useState<DomainResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (d = domain, s = selector) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<DomainResult>(`/api/deliverability/domain?${new URLSearchParams({ ...(d && { domain: d }), ...(s && { selector: s }) })}`);
      setRes(r);
      setDomain(r.domain);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [domain, selector]);
  useEffect(() => {
    const t = setTimeout(() => void run("", ""), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once with the SMTP sender's domain
  }, []);

  return (
    <Card title="Sending domain" description="SPF, DKIM and DMARC prove your emails really come from you.">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <Field label="Domain" className="min-w-40 flex-1">
          <input className={inputCls} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="example.com" />
        </Field>
        <Field label="DKIM selector" className="w-36">
          <input className={inputCls} value={selector} onChange={(e) => setSelector(e.target.value)} placeholder="auto" />
        </Field>
        <Button icon="search" loading={busy} type="submit">
          Check
        </Button>
      </form>
      {err && (
        <div className="mt-4">
          <Callout tone="amber">
            {err}{" "}
            {/SMTP/.test(err) && (
              <button className="underline" onClick={() => onGo("smtp")}>
                Open SMTP settings
              </button>
            )}
          </Callout>
        </div>
      )}
      {res && (
        <div className="mt-5 space-y-3">
          <div className="flex items-center gap-3">
            <span className={`text-3xl font-semibold tabular-nums ${res.score >= 80 ? "text-emerald-600" : res.score >= 50 ? "text-amber-600" : "text-rose-600"}`}>{res.score}</span>
            <span className="text-sm text-zinc-500">/ 100 for {res.domain}</span>
          </div>
          {res.checks.map((c) => (
            <div key={c.title} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">{c.title}</p>
                <Badge tone={TONE[c.status]} dot>
                  {c.status === "pass" ? "OK" : c.status === "warn" ? "Check" : "Missing"}
                </Badge>
              </div>
              <p className="mt-1 text-sm text-zinc-500">{c.detail}</p>
              {c.record && <code className="mt-2 block truncate rounded-lg bg-zinc-100 px-2 py-1 font-mono text-xs dark:bg-zinc-900">{c.record}</code>}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function ContentCheck() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [tid, setTid] = useState("");
  const [res, setRes] = useState<ContentResult | null>(null);
  useEffect(() => {
    api<Template[]>("/api/templates").then((t) => {
      setTemplates(t);
      if (t[0]) setTid(t[0].id);
    });
  }, []);
  const tpl = templates.find((t) => t.id === tid);
  useEffect(() => {
    if (!tpl) return;
    let live = true;
    api<ContentResult>("/api/deliverability/content", json("POST", { subject: tpl.subject, body: tpl.body })).then((r) => live && setRes(r));
    return () => {
      live = false;
    };
  }, [tpl]);

  return (
    <Card title="Spam check" description="Scores a template for common spam-filter triggers." actions={tpl ? <SendTestEmail subject={tpl.subject} body={tpl.body} data={{}} dataLabel="sample data" /> : undefined}>
      {templates.length === 0 ? (
        <p className="text-sm text-zinc-500">Create a template first.</p>
      ) : (
        <>
          <Field label="Template">
            <select className={inputCls} value={tid} onChange={(e) => setTid(e.target.value)}>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          {res && (
            <div className="mt-5">
              <div className="flex items-center gap-3">
                <Badge tone={res.level === "good" ? "green" : res.level === "ok" ? "amber" : "red"} dot>
                  {res.level === "good" ? "Looks good" : res.level === "ok" ? "Some risk" : "Likely spam"}
                </Badge>
                <span className="text-sm text-zinc-500">Risk score {res.score} / 10</span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                <div className={`h-full rounded-full ${res.level === "good" ? "bg-emerald-500" : res.level === "ok" ? "bg-amber-500" : "bg-rose-500"}`} style={{ width: `${Math.max(4, res.score * 10)}%` }} />
              </div>
              {res.issues.length === 0 ? (
                <p className="mt-4 text-sm text-zinc-500">No issues found.</p>
              ) : (
                <ul className="mt-4 space-y-2 text-sm">
                  {res.issues.map((i) => (
                    <li key={i.text} className="flex gap-2">
                      <Icon name={i.weight ? "alert" : "bolt"} className={`mt-0.5 h-4 w-4 shrink-0 ${i.weight ? "text-amber-500" : "text-zinc-400"}`} />
                      {i.text}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-4 text-xs text-zinc-500">Best final check: send a test to a Gmail and an Outlook address and see which folder it lands in.</p>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
