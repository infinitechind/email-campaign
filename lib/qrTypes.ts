import type { QrDoc, QrType, Utm } from "./db";

/**
 * QR code types. Everything except Wi-Fi is "dynamic": the code encodes the short link, so scans are
 * tracked and the content can be edited after printing. Wi-Fi must be encoded directly (phones join
 * networks only from a raw WIFI: payload), so it's static and untracked.
 */
export const QR_TYPES: { id: QrType; label: string; dynamic: boolean }[] = [
  { id: "url", label: "Website", dynamic: true },
  { id: "page", label: "Landing page", dynamic: true },
  { id: "vcard", label: "Contact card", dynamic: true },
  { id: "app", label: "App download", dynamic: true },
  { id: "whatsapp", label: "WhatsApp", dynamic: true },
  { id: "phone", label: "Phone call", dynamic: true },
  { id: "sms", label: "SMS", dynamic: true },
  { id: "email", label: "Email", dynamic: true },
  { id: "text", label: "Text", dynamic: true },
  { id: "wifi", label: "Wi-Fi", dynamic: false },
];

const str = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const httpUrl = (v: unknown): string | null => {
  let s = str(v, 2048);
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
};
const phone = (v: unknown) => str(v, 40).replace(/[^\d+]/g, "");

/** Validate the type-specific payload. Returns clean content (and, for url, the target) or an error. */
export function cleanContent(type: QrType, raw: unknown): { ok: true; content: Record<string, unknown> | null; targetUrl?: string } | { ok: false; error: string } {
  const c = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  switch (type) {
    case "url":
      return { ok: true, content: null };
    case "vcard": {
      const out = { firstName: str(c.firstName, 80), lastName: str(c.lastName, 80), org: str(c.org, 120), title: str(c.title, 120), phone: str(c.phone, 40), email: str(c.email, 200), website: httpUrl(c.website) ?? "", address: str(c.address, 300), note: str(c.note, 500) };
      if (!out.firstName && !out.lastName && !out.org) return { ok: false, error: "Add a name or company" };
      return { ok: true, content: out };
    }
    case "wifi": {
      const enc = ["WPA", "WEP", "nopass"].includes(String(c.encryption)) ? String(c.encryption) : "WPA";
      const out = { ssid: str(c.ssid, 64), password: enc === "nopass" ? "" : str(c.password, 128), encryption: enc, hidden: !!c.hidden };
      if (!out.ssid) return { ok: false, error: "Enter the network name (SSID)" };
      return { ok: true, content: out };
    }
    case "phone":
    case "sms":
    case "whatsapp": {
      const out = { phone: phone(c.phone), message: str(c.message, 500) };
      if (out.phone.replace(/\D/g, "").length < 5) return { ok: false, error: "Enter a phone number with country code" };
      return { ok: true, content: out };
    }
    case "email": {
      const out = { to: str(c.to, 200), subject: str(c.subject, 200), body: str(c.body, 1000) };
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.to)) return { ok: false, error: "Enter a valid email address" };
      return { ok: true, content: out };
    }
    case "app": {
      const out = { ios: httpUrl(c.ios) ?? "", android: httpUrl(c.android) ?? "", fallback: httpUrl(c.fallback) ?? "" };
      if (!out.ios && !out.android) return { ok: false, error: "Add an App Store or Google Play link" };
      return { ok: true, content: out, targetUrl: out.fallback || out.ios || out.android };
    }
    case "text": {
      const out = { text: str(c.text, 2000) };
      if (!out.text) return { ok: false, error: "Enter the text to show" };
      return { ok: true, content: out };
    }
    case "page": {
      const links = (Array.isArray(c.links) ? c.links : [])
        .map((l: Record<string, unknown>) => ({ label: str(l?.label, 80), url: httpUrl(l?.url) ?? "" }))
        .filter((l) => l.label && l.url)
        .slice(0, 20);
      const out = { title: str(c.title, 100), description: str(c.description, 500), avatar: httpUrl(c.avatar) ?? "", theme: /^#[0-9a-f]{6}$/i.test(String(c.theme)) ? String(c.theme) : "#4f46e5", links };
      if (!out.title) return { ok: false, error: "Give the page a title" };
      return { ok: true, content: out };
    }
    default:
      return { ok: false, error: "Unknown QR type" };
  }
}

/** Raw payload for static types (what the QR image itself encodes). */
export function staticPayload(type: QrType | undefined, content: Record<string, unknown> | null | undefined): string | null {
  if (type !== "wifi" || !content) return null;
  const e = (s: unknown) => String(s ?? "").replace(/([\\;,:"])/g, "\\$1");
  return `WIFI:T:${content.encryption === "nopass" ? "nopass" : e(content.encryption)};S:${e(content.ssid)};${content.password ? `P:${e(content.password)};` : ""}${content.hidden ? "H:true;" : ""};`;
}

export function withUtm(url: string, utm: Utm | null | undefined): string {
  if (!utm) return url;
  try {
    const u = new URL(url);
    for (const [k, v] of Object.entries(utm)) if (v && !u.searchParams.has(`utm_${k}`)) u.searchParams.set(`utm_${k}`, String(v));
    return u.toString();
  } catch {
    return url;
  }
}

export function cleanUtm(v: unknown): Utm | null {
  if (!v || typeof v !== "object") return null;
  const out: Utm = {};
  for (const k of ["source", "medium", "campaign", "term", "content"] as const) {
    const s = str((v as Record<string, unknown>)[k], 100);
    if (s) out[k] = s;
  }
  return Object.keys(out).length ? out : null;
}

/* ------------------------------------------------------------------ What a scan returns */

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const vEsc = (s: unknown) => String(s ?? "").replace(/([\\;,])/g, "\\$1").replace(/\n/g, "\\n");

function shell(title: string, inner: string, theme = "#4f46e5", extraHead = "") {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${extraHead}
<style>:root{--t:${theme}}*{box-sizing:border-box}body{margin:0;min-height:100vh;font-family:system-ui,-apple-system,sans-serif;background:#f6f7fb;color:#18181b;display:flex;justify-content:center}
main{width:100%;max-width:28rem;padding:2.5rem 1.25rem;text-align:center}h1{font-size:1.4rem;margin:.75rem 0 .35rem}p{color:#52525b;line-height:1.5;white-space:pre-wrap}
.avatar{width:88px;height:88px;border-radius:50%;object-fit:cover;box-shadow:0 4px 14px rgba(0,0,0,.12)}
a.btn{display:block;margin:.65rem 0;padding:.9rem 1rem;border-radius:.9rem;background:var(--t);color:#fff;text-decoration:none;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,.08)}
a.btn.alt{background:#fff;color:#18181b;border:1px solid #e4e4e7}
@media (prefers-color-scheme:dark){body{background:#09090b;color:#ededed}p{color:#a1a1aa}a.btn.alt{background:#18181b;color:#ededed;border-color:#3f3f46}}</style></head>
<body><main>${inner}</main></body></html>`;
}
const html = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
const redirect = (url: string) => new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

/** A page with a button for app schemes (tel:, sms:, mailto:) — some in-app browsers block automatic redirects to them. */
function schemePage(title: string, label: string, href: string, note = "") {
  return html(shell(title, `<h1>${esc(title)}</h1>${note ? `<p>${esc(note)}</p>` : ""}<a class="btn" href="${esc(href)}">${esc(label)}</a>`, "#4f46e5", `<meta http-equiv="refresh" content="0;url=${esc(href)}">`));
}

/** Response for a scan of a dynamic QR code. */
export function scanResponse(qr: QrDoc, userAgent: string): Response {
  const c = (qr.content ?? {}) as Record<string, string & unknown>;
  switch (qr.type ?? "url") {
    case "url":
      return redirect(withUtm(qr.targetUrl, qr.utm));
    case "app": {
      const ios = /iphone|ipad|ipod|macintosh.*mobile/i.test(userAgent);
      const android = /android/i.test(userAgent);
      const to = (ios && c.ios) || (android && c.android) || c.fallback || c.ios || c.android;
      if (to && (ios || android || c.fallback)) return redirect(withUtm(String(to), qr.utm));
      return html(
        shell(qr.name, `<h1>${esc(qr.name)}</h1><p>Download the app</p>${c.ios ? `<a class="btn" href="${esc(c.ios)}">App Store</a>` : ""}${c.android ? `<a class="btn" href="${esc(c.android)}">Google Play</a>` : ""}`),
      );
    }
    case "vcard": {
      const v = [
        "BEGIN:VCARD",
        "VERSION:3.0",
        `N:${vEsc(c.lastName)};${vEsc(c.firstName)};;;`,
        `FN:${vEsc([c.firstName, c.lastName].filter(Boolean).join(" ") || c.org)}`,
        c.org && `ORG:${vEsc(c.org)}`,
        c.title && `TITLE:${vEsc(c.title)}`,
        c.phone && `TEL;TYPE=CELL:${vEsc(c.phone)}`,
        c.email && `EMAIL:${vEsc(c.email)}`,
        c.website && `URL:${vEsc(c.website)}`,
        c.address && `ADR;TYPE=WORK:;;${vEsc(c.address)};;;;`,
        c.note && `NOTE:${vEsc(c.note)}`,
        "END:VCARD",
      ]
        .filter(Boolean)
        .join("\r\n");
      const file = (([c.firstName, c.lastName].filter(Boolean).join("-") || c.org || "contact") as string).replace(/[^\w-]+/g, "_");
      return new Response(v + "\r\n", { headers: { "Content-Type": "text/vcard; charset=utf-8", "Content-Disposition": `inline; filename="${file}.vcf"`, "Cache-Control": "no-store" } });
    }
    case "phone":
      return schemePage(`Call ${c.phone}`, `Call ${c.phone}`, `tel:${c.phone}`);
    case "sms":
      return schemePage(`Text ${c.phone}`, "Open messages", `sms:${c.phone}${c.message ? `?&body=${encodeURIComponent(c.message)}` : ""}`);
    case "whatsapp":
      return redirect(`https://wa.me/${String(c.phone).replace(/\D/g, "")}${c.message ? `?text=${encodeURIComponent(c.message)}` : ""}`);
    case "email": {
      const q = new URLSearchParams();
      if (c.subject) q.set("subject", c.subject);
      if (c.body) q.set("body", c.body);
      return schemePage(`Email ${c.to}`, "Write email", `mailto:${c.to}${q.size ? `?${q.toString().replace(/\+/g, "%20")}` : ""}`);
    }
    case "text":
      return html(shell(qr.name, `<h1>${esc(qr.name)}</h1><p>${esc(c.text)}</p>`));
    case "page": {
      const links = (qr.content?.links as { label: string; url: string }[] | undefined) ?? [];
      return html(
        shell(
          c.title,
          `${c.avatar ? `<img class="avatar" src="${esc(c.avatar)}" alt="">` : ""}<h1>${esc(c.title)}</h1>${c.description ? `<p>${esc(c.description)}</p>` : ""}${links
            .map((l) => `<a class="btn" href="${esc(withUtm(l.url, qr.utm))}" rel="noopener">${esc(l.label)}</a>`)
            .join("")}`,
          c.theme || "#4f46e5",
        ),
      );
    }
    case "wifi":
      return html(shell("Wi-Fi", `<h1>Wi-Fi: ${esc(c.ssid)}</h1><p>Point your phone's camera at the QR code to join this network.</p>`));
    default:
      return redirect(qr.targetUrl);
  }
}
