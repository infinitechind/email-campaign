"use client";

import { useCallback, useEffect, useState } from "react";
import { api, Badge, Button, Callout, Card, EmptyState, Field, Icon, inputCls, json, Modal, PageHeader, useUi, type Tone } from "./common";
import { Segmented } from "./SendPanel";
import { can, useWorkspace } from "./workspace";

type ListInfo = { id: string; name: string; count: number };
type Contact = { id: string; email: string; fields: Record<string, string>; tags: string[]; lists: { id: string; name: string }[]; suppressed: boolean; updatedAt: string };
type Suppression = { email: string; reason: "unsubscribed" | "bounced" | "complained" | "manual"; source: string | null; at: string };

const REASON_TONE: Record<Suppression["reason"], Tone> = { unsubscribed: "amber", bounced: "red", complained: "red", manual: "zinc" };
const fmtDate = (s: string) => new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function ContactsPanel() {
  const [view, setView] = useState<"contacts" | "suppressed">("contacts");
  return (
    <>
      <PageHeader title="Contacts" description="Saved audiences for campaigns, and everyone who must not be emailed again." />
      <div className="mb-5">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: "contacts", label: "Contacts & lists" },
            { value: "suppressed", label: "Do-not-email list" },
          ]}
        />
      </div>
      {view === "contacts" ? <Contacts /> : <Suppressions />}
    </>
  );
}

/* ------------------------------------------------------------------ Contacts */

function Contacts() {
  const { toast, confirm } = useUi();
  const ws = useWorkspace();
  const editor = can(ws, "editor");
  const [lists, setLists] = useState<ListInfo[]>([]);
  const [total, setTotal] = useState(0);
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);
  const [listId, setListId] = useState("");
  const [tag, setTag] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ total: number; rows: Contact[] } | null>(null);
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Contact | null>(null);
  const [newList, setNewList] = useState<string | null>(null);

  const loadMeta = useCallback(() => {
    api<{ lists: ListInfo[]; total: number }>("/api/lists").then((r) => {
      setLists(r.lists);
      setTotal(r.total);
    });
    api<{ tag: string; count: number }[]>("/api/contacts/tags").then(setTags);
  }, []);
  const load = useCallback(() => {
    const p = new URLSearchParams({ page: String(page), ...(listId && { list: listId }), ...(tag && { tag }), ...(q && { q }) });
    api<{ total: number; rows: Contact[] }>(`/api/contacts?${p}`).then(setData);
  }, [page, listId, tag, q]);

  useEffect(() => {
    const t = setTimeout(loadMeta, 0);
    return () => clearTimeout(t);
  }, [loadMeta]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const refresh = () => {
    loadMeta();
    load();
  };
  const exportUrl = `/api/contacts?format=csv${listId ? `&list=${listId}` : ""}${tag ? `&tag=${encodeURIComponent(tag)}` : ""}`;
  const currentList = lists.find((l) => l.id === listId);

  async function createList() {
    try {
      const r = await api<{ id: string }>("/api/lists", json("POST", { name: newList }));
      setNewList(null);
      loadMeta();
      setListId(r.id);
    } catch (e) {
      toast("err", "Could not create list", (e as Error).message);
    }
  }
  async function deleteList(l: ListInfo) {
    const ok = await confirm({ title: `Delete list “${l.name}”?`, body: "Its contacts stay in your workspace (they just leave this list).", confirmLabel: "Delete list", danger: true });
    if (!ok) return;
    await api(`/api/lists/${l.id}`, { method: "DELETE" });
    setListId("");
    refresh();
  }
  async function removeContact(c: Contact) {
    const ok = await confirm({ title: `Delete ${c.email}?`, body: "Removes the contact from all lists. (Unsubscribes are kept on the do-not-email list.)", confirmLabel: "Delete", danger: true });
    if (!ok) return;
    await api(`/api/contacts/${c.id}`, { method: "DELETE" });
    refresh();
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
      <div className="space-y-1 self-start">
        <ListButton active={!listId} onClick={() => { setListId(""); setPage(0); }} label="All contacts" count={total} />
        <p className="px-3 pt-3 pb-1 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">Lists</p>
        {lists.map((l) => (
          <ListButton key={l.id} active={listId === l.id} onClick={() => { setListId(l.id); setPage(0); }} label={l.name} count={l.count} />
        ))}
        {editor &&
          (newList === null ? (
            <button onClick={() => setNewList("")} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10">
              <Icon name="plus" className="h-4 w-4" /> New list
            </button>
          ) : (
            <div className="flex gap-1 p-1">
              <input className={`${inputCls} py-1.5`} autoFocus value={newList} onChange={(e) => setNewList(e.target.value)} onKeyDown={(e) => e.key === "Enter" && newList.trim() && void createList()} placeholder="List name" />
              <Button className="px-2" icon="check" aria-label="Create list" disabled={!newList.trim()} onClick={() => void createList()} />
            </div>
          ))}
        {tags.length > 0 && (
          <>
            <p className="px-3 pt-3 pb-1 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">Tags</p>
            <div className="flex flex-wrap gap-1.5 px-2">
              {tags.slice(0, 30).map((t) => (
                <button
                  key={t.tag}
                  onClick={() => { setTag(tag === t.tag ? "" : t.tag); setPage(0); }}
                  className={`rounded-full px-2.5 py-1 text-xs transition ${tag === t.tag ? "bg-indigo-600 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300"}`}
                >
                  {t.tag} <span className="opacity-60">{t.count}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      <Card
        padded={false}
        title={currentList ? currentList.name : tag ? `Tag: ${tag}` : "All contacts"}
        description={`${(data?.total ?? 0).toLocaleString()} contact${data?.total === 1 ? "" : "s"}`}
        actions={
          <>
            <a href={exportUrl} download className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-sm font-medium text-zinc-700 shadow-xs hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
              <Icon name="download" /> Export
            </a>
            {editor && (
              <>
                <Button variant="secondary" icon="plus" onClick={() => setAdding(true)}>
                  Add
                </Button>
                <Button icon="upload" onClick={() => setImporting(true)}>
                  Import CSV
                </Button>
              </>
            )}
            {currentList && editor && <Button variant="ghost" icon="trash" aria-label="Delete list" className="text-rose-600" onClick={() => void deleteList(currentList)} />}
          </>
        }
      >
        <div className="border-b border-zinc-100 p-3 dark:border-zinc-800">
          <div className="relative">
            <Icon name="search" className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input className={`${inputCls} pl-9`} placeholder="Search by email" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
          </div>
        </div>
        {data && data.rows.length === 0 ? (
          <EmptyState icon="user" title={q || tag || listId ? "No matching contacts" : "No contacts yet"}>
            {!q && !tag && !listId && "Import a CSV with an email column — other columns become fields you can use as {{placeholders}}."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-xs text-zinc-500">
                <tr className="border-b border-zinc-100 dark:border-zinc-800">
                  <th className="px-4 py-2.5 font-medium">Email</th>
                  <th className="px-3 py-2.5 font-medium">Fields</th>
                  <th className="px-3 py-2.5 font-medium">Tags & lists</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                {data?.rows.map((c) => (
                  <tr key={c.id} className="hover:bg-zinc-50/60 dark:hover:bg-zinc-900/40">
                    <td className="px-4 py-2.5">
                      <span className="font-medium">{c.email}</span>
                      {c.suppressed && (
                        <span className="ml-2">
                          <Badge tone="amber">do not email</Badge>
                        </span>
                      )}
                    </td>
                    <td className="max-w-xs truncate px-3 py-2.5 text-xs text-zinc-500">
                      {Object.entries(c.fields)
                        .slice(0, 4)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(" · ")}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {c.tags.map((t) => (
                          <Badge key={t} tone="indigo">{t}</Badge>
                        ))}
                        {c.lists.map((l) => (
                          <Badge key={l.id}>{l.name}</Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {editor && (
                        <>
                          <Button variant="ghost" icon="edit" aria-label={`Edit ${c.email}`} className="px-2" onClick={() => setEditing(c)} />
                          <Button variant="ghost" icon="trash" aria-label={`Delete ${c.email}`} className="px-2 text-rose-600" onClick={() => void removeContact(c)} />
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > 100 && (
          <div className="flex items-center justify-between border-t border-zinc-100 px-4 py-2.5 text-xs text-zinc-500 dark:border-zinc-800">
            <span>
              {page * 100 + 1}–{Math.min(data.total, (page + 1) * 100)} of {data.total.toLocaleString()}
            </span>
            <div className="flex gap-1">
              <Button variant="secondary" icon="chevronLeft" aria-label="Previous page" className="px-2" disabled={page === 0} onClick={() => setPage((p) => p - 1)} />
              <Button variant="secondary" icon="chevronRight" aria-label="Next page" className="px-2" disabled={(page + 1) * 100 >= data.total} onClick={() => setPage((p) => p + 1)} />
            </div>
          </div>
        )}
      </Card>

      {importing && <ImportModal lists={lists} defaultList={listId} onClose={() => setImporting(false)} onDone={() => { setImporting(false); refresh(); }} />}
      {(adding || editing) && <ContactModal contact={editing} lists={lists} defaultList={listId} onClose={() => { setAdding(false); setEditing(null); }} onDone={() => { setAdding(false); setEditing(null); refresh(); }} />}
    </div>
  );
}

function ListButton({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition ${active ? "bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"}`}
    >
      <span className="truncate">{label}</span>
      <span className="text-xs text-zinc-400 tabular-nums">{count.toLocaleString()}</span>
    </button>
  );
}

function ImportModal({ lists, defaultList, onClose, onDone }: { lists: ListInfo[]; defaultList: string; onClose: () => void; onDone: () => void }) {
  const { toast } = useUi();
  const [file, setFile] = useState<File | null>(null);
  const [target, setTarget] = useState(defaultList || (lists.length ? lists[0].id : "__new"));
  const [newName, setNewName] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  async function run() {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (target === "__new") fd.append("newList", newName);
      else if (target) fd.append("listId", target);
      fd.append("tags", tags);
      const r = await api<{ created: number; updated: number; invalidCount: number }>("/api/contacts/import", { method: "POST", body: fd });
      toast("ok", `${r.created.toLocaleString()} added, ${r.updated.toLocaleString()} updated`, r.invalidCount ? `${r.invalidCount} invalid address(es) skipped` : undefined);
      onDone();
    } catch (e) {
      toast("err", "Import failed", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Import contacts"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button icon="upload" loading={busy} disabled={!file || (target === "__new" && !newName.trim())} onClick={() => void run()}>Import</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="CSV file" hint="Needs an “email” column. Other columns become fields; existing contacts are updated, never duplicated.">
          <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-indigo-700" />
        </Field>
        <Field label="Add to list">
          <select className={inputCls} value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">No list</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
            <option value="__new">+ New list…</option>
          </select>
        </Field>
        {target === "__new" && (
          <Field label="New list name">
            <input className={inputCls} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Newsletter subscribers" />
          </Field>
        )}
        <Field label="Tags (optional)" hint="Comma-separated, e.g. vip, 2026-expo">
          <input className={inputCls} value={tags} onChange={(e) => setTags(e.target.value)} />
        </Field>
        <Callout tone="indigo">Only import people who agreed to hear from you. Addresses on the do-not-email list are imported but never emailed.</Callout>
      </div>
    </Modal>
  );
}

function ContactModal({ contact, lists, defaultList, onClose, onDone }: { contact: Contact | null; lists: ListInfo[]; defaultList: string; onClose: () => void; onDone: () => void }) {
  const { toast } = useUi();
  const [email, setEmail] = useState(contact?.email ?? "");
  const [fields, setFields] = useState<[string, string][]>(contact ? Object.entries(contact.fields) : [["name", ""]]);
  const [tags, setTags] = useState(contact?.tags.join(", ") ?? "");
  const [inLists, setInLists] = useState<string[]>(contact ? contact.lists.map((l) => l.id) : defaultList ? [defaultList] : []);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const f = Object.fromEntries(fields.filter(([k, v]) => k.trim() && v.trim()));
      if (contact) await api(`/api/contacts/${contact.id}`, json("PATCH", { fields: f, tags, lists: inLists }));
      else {
        await api("/api/contacts", json("POST", { email, fields: f, tags, listId: inLists[0] }));
        if (inLists.length > 1) toast("info", "Added to the first list", "Edit the contact to add more lists.");
      }
      onDone();
    } catch (e) {
      toast("err", "Could not save contact", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={contact ? `Edit ${contact.email}` : "Add contact"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={() => void save()} disabled={!contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)}>Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        {!contact && (
          <Field label="Email">
            <input className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus inputMode="email" />
          </Field>
        )}
        <div>
          <p className="mb-1.5 text-xs font-medium tracking-wide text-zinc-600 uppercase dark:text-zinc-400">Fields</p>
          <div className="space-y-2">
            {fields.map(([k, v], i) => (
              <div key={i} className="flex gap-2">
                <input className={`${inputCls} w-1/3`} value={k} placeholder="field" onChange={(e) => setFields((f) => f.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} />
                <input className={inputCls} value={v} placeholder="value" onChange={(e) => setFields((f) => f.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} />
                <Button variant="ghost" icon="x" aria-label="Remove field" className="px-2" onClick={() => setFields((f) => f.filter((_, j) => j !== i))} />
              </div>
            ))}
            <Button variant="ghost" icon="plus" className="text-xs" onClick={() => setFields((f) => [...f, ["", ""]])}>Add field</Button>
          </div>
        </div>
        <Field label="Tags" hint="Comma-separated">
          <input className={inputCls} value={tags} onChange={(e) => setTags(e.target.value)} />
        </Field>
        {lists.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-medium tracking-wide text-zinc-600 uppercase dark:text-zinc-400">Lists</p>
            <div className="flex flex-wrap gap-3 text-sm">
              {lists.map((l) => (
                <label key={l.id} className="flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={inLists.includes(l.id)} onChange={(e) => setInLists((s) => (e.target.checked ? [...s, l.id] : s.filter((x) => x !== l.id)))} />
                  {l.name}
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ Do-not-email list */

function Suppressions() {
  const { toast, confirm } = useUi();
  const ws = useWorkspace();
  const [q, setQ] = useState("");
  const [reason, setReason] = useState("");
  const [data, setData] = useState<{ total: number; counts: Record<string, number>; rows: Suppression[] } | null>(null);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");

  const load = useCallback(() => {
    const p = new URLSearchParams({ ...(q && { q }), ...(reason && { reason }) });
    api<{ total: number; counts: Record<string, number>; rows: Suppression[] }>(`/api/suppressions?${p}`).then(setData);
  }, [q, reason]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  async function add() {
    try {
      const r = await api<{ added: number }>("/api/suppressions", json("POST", { text }));
      toast("ok", `${r.added} address(es) added`);
      setAdding(false);
      setText("");
      load();
    } catch (e) {
      toast("err", "Could not add", (e as Error).message);
    }
  }
  async function remove(s: Suppression) {
    const ok = await confirm({
      title: `Remove ${s.email}?`,
      body: s.reason === "unsubscribed" || s.reason === "complained" ? "This person asked not to be emailed. Only remove them if they've explicitly opted back in." : "They'll receive future campaigns again.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    await api(`/api/suppressions?email=${encodeURIComponent(s.email)}`, { method: "DELETE" });
    load();
  }
  const counts = data?.counts ?? {};

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(["unsubscribed", "bounced", "complained", "manual"] as const).map((r) => (
          <button
            key={r}
            onClick={() => setReason(reason === r ? "" : r)}
            className={`rounded-2xl border bg-white p-4 text-left shadow-sm transition dark:bg-zinc-950 ${reason === r ? "border-indigo-500 ring-4 ring-indigo-500/10" : "border-zinc-200/80 dark:border-zinc-800"}`}
          >
            <p className="text-2xl font-semibold tabular-nums">{(counts[r] ?? 0).toLocaleString()}</p>
            <p className="text-xs text-zinc-500 capitalize">{r === "manual" ? "Added manually" : r}</p>
          </button>
        ))}
      </div>
      <Card
        padded={false}
        title="Do-not-email list"
        description="Campaigns skip these addresses automatically. Unsubscribes, hard bounces and spam complaints are added for you."
        actions={
          <>
            <a href="/api/suppressions?format=csv" download className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-sm font-medium text-zinc-700 shadow-xs hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
              <Icon name="download" /> Export
            </a>
            {can(ws, "editor") && (
              <Button icon="plus" onClick={() => setAdding(true)}>
                Add addresses
              </Button>
            )}
          </>
        }
      >
        <div className="border-b border-zinc-100 p-3 dark:border-zinc-800">
          <div className="relative">
            <Icon name="search" className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input className={`${inputCls} pl-9`} placeholder="Search by email" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {data && data.rows.length === 0 ? (
          <EmptyState icon="check" title="Nobody here yet">Unsubscribes and bounces will appear here automatically.</EmptyState>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-zinc-500">
              <tr className="border-b border-zinc-100 dark:border-zinc-800">
                <th className="px-4 py-2.5 font-medium">Email</th>
                <th className="px-3 py-2.5 font-medium">Reason</th>
                <th className="hidden px-3 py-2.5 font-medium sm:table-cell">Added</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {data?.rows.map((s) => (
                <tr key={s.email}>
                  <td className="px-4 py-2.5 font-medium">{s.email}</td>
                  <td className="px-3 py-2.5">
                    <Badge tone={REASON_TONE[s.reason]}>{s.reason}</Badge>
                    {s.source && <span className="ml-2 text-xs text-zinc-400">via {s.source}</span>}
                  </td>
                  <td className="hidden px-3 py-2.5 text-xs text-zinc-500 sm:table-cell">{fmtDate(s.at)}</td>
                  <td className="px-4 py-2.5 text-right">
                    {can(ws, "admin") && <Button variant="ghost" icon="trash" aria-label={`Remove ${s.email}`} className="px-2 text-rose-600" onClick={() => void remove(s)} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="Add to do-not-email list"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdding(false)}>Cancel</Button>
            <Button onClick={() => void add()} disabled={!text.trim()}>Add</Button>
          </>
        }
      >
        <Field label="Email addresses" hint="One per line, or separated by commas.">
          <textarea className={`${inputCls} h-40 font-mono text-xs`} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        </Field>
      </Modal>
    </div>
  );
}
