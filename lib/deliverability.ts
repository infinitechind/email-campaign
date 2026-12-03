import { resolveMx, resolveTxt } from "node:dns/promises";

type Check = { status: "pass" | "warn" | "fail"; title: string; detail: string; record?: string | null };

const txt = async (name: string) => {
  try {
    return (await resolveTxt(name)).map((r) => r.join(""));
  } catch {
    return [];
  }
};

const COMMON_SELECTORS = ["default", "google", "selector1", "selector2", "k1", "k2", "s1", "s2", "mail", "dkim", "smtp", "mandrill", "mxvault", "zoho", "sendgrid", "pm", "amazonses", "mailjet", "brevo"];

/** SPF / DKIM / DMARC / MX checks for the sending domain. */
export async function checkDomain(domain: string, selector?: string | null): Promise<{ domain: string; checks: Check[]; score: number }> {
  const checks: Check[] = [];

  let mx: string[] = [];
  try {
    mx = (await resolveMx(domain)).sort((a, b) => a.priority - b.priority).map((m) => m.exchange);
  } catch {
    /* none */
  }
  checks.push(mx.length ? { status: "pass", title: "MX records", detail: `Receives mail via ${mx.slice(0, 3).join(", ")}`, record: mx.join(", ") } : { status: "warn", title: "MX records", detail: "No MX record — replies and bounces to this domain can't be delivered." });

  const spf = (await txt(domain)).filter((r) => /^v=spf1\b/i.test(r));
  if (spf.length === 0) checks.push({ status: "fail", title: "SPF", detail: "No SPF record. Add a TXT record like `v=spf1 include:<your provider> ~all` so receivers know your SMTP server may send for this domain." });
  else if (spf.length > 1) checks.push({ status: "fail", title: "SPF", detail: "More than one SPF record — receivers treat that as an error. Merge them into one.", record: spf.join(" | ") });
  else if (/\+all\b/.test(spf[0])) checks.push({ status: "fail", title: "SPF", detail: "SPF ends in +all, which lets anyone send as your domain.", record: spf[0] });
  else {
    // "redirect=" hands the whole policy to another record (e.g. Google's _spf.google.com) — that's complete too.
    const complete = /[~-]all\b|\bredirect=/.test(spf[0]);
    checks.push({ status: complete ? "pass" : "warn", title: "SPF", detail: complete ? "SPF record found." : "SPF record found but doesn't end with ~all or -all.", record: spf[0] });
  }

  const selectors = selector ? [selector] : COMMON_SELECTORS;
  let dkim: { sel: string; rec: string } | null = null;
  for (const sel of selectors) {
    const r = (await txt(`${sel}._domainkey.${domain}`)).find((x) => /v=DKIM1|k=rsa|p=/i.test(x));
    if (r) {
      dkim = { sel, rec: r };
      break;
    }
  }
  checks.push(
    dkim
      ? { status: /p=;|p=$/.test(dkim.rec) ? "fail" : "pass", title: "DKIM", detail: /p=;|p=$/.test(dkim.rec) ? `Selector "${dkim.sel}" is revoked (empty key).` : `DKIM key found for selector "${dkim.sel}".`, record: `${dkim.rec.slice(0, 80)}${dkim.rec.length > 80 ? "…" : ""}` }
      : { status: selector ? "fail" : "warn", title: "DKIM", detail: selector ? `No DKIM key at ${selector}._domainkey.${domain}.` : "No DKIM key at common selectors. Enter your provider's selector (from the DKIM-Signature header, s=…) to check it." },
  );

  const dmarc = (await txt(`_dmarc.${domain}`)).find((r) => /^v=DMARC1/i.test(r));
  if (!dmarc) checks.push({ status: "fail", title: "DMARC", detail: "No DMARC record. Gmail and Yahoo require one for bulk senders — start with `v=DMARC1; p=none; rua=mailto:dmarc@" + domain + "`." });
  else {
    const p = /;\s*p=(\w+)/i.exec(dmarc)?.[1]?.toLowerCase();
    checks.push({ status: "pass", title: "DMARC", detail: `DMARC policy: ${p ?? "?"}${p === "none" ? " (monitoring only — fine to start, consider quarantine later)" : ""}.`, record: dmarc });
  }

  const score = Math.round((checks.reduce((n, c) => n + (c.status === "pass" ? 1 : c.status === "warn" ? 0.5 : 0), 0) / checks.length) * 100);
  return { domain, checks, score };
}

const SPAM_WORDS = ["free", "winner", "win", "cash", "prize", "guarantee", "guaranteed", "risk-free", "act now", "urgent", "limited time", "click here", "buy now", "order now", "100%", "$$$", "no cost", "credit card", "earn money", "make money", "double your", "congratulations", "you have been selected", "dear friend", "miracle", "lowest price", "best price", "viagra", "casino", "crypto", "bitcoin", "loan", "debt", "income", "extra cash", "no obligation", "special promotion", "this isn't spam", "unsubscribe"];

/** Heuristic content check (0 = clean … 10 = very spammy) with actionable notes. */
export function checkContent(subject: string, html: string): { score: number; level: "good" | "ok" | "risky"; issues: { weight: number; text: string }[] } {
  const issues: { weight: number; text: string }[] = [];
  const text = html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  const all = `${subject} ${text}`.toLowerCase();

  const words = SPAM_WORDS.filter((w) => w !== "unsubscribe" && new RegExp(`(^|\\W)${w.replace(/[$]/g, "\\$")}(\\W|$)`, "i").test(all));
  if (words.length) issues.push({ weight: Math.min(3, words.length * 0.6), text: `Spam-trigger words: ${words.slice(0, 8).map((w) => `“${w}”`).join(", ")}` });
  const letters = subject.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 6 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.6) issues.push({ weight: 1.5, text: "Subject is mostly CAPITAL LETTERS" });
  if ((subject.match(/!/g) ?? []).length >= 2) issues.push({ weight: 1, text: "Multiple exclamation marks in the subject" });
  if (subject.length > 78) issues.push({ weight: 0.5, text: `Long subject (${subject.length} chars) — it'll be cut off on phones` });
  if (!subject.trim()) issues.push({ weight: 2, text: "Empty subject" });
  if (/^(re|fwd?):/i.test(subject.trim())) issues.push({ weight: 1.5, text: "Fake “Re:/Fwd:” subject prefix" });
  const links = (html.match(/<a\b[^>]*href/gi) ?? []).length;
  if (links > 15) issues.push({ weight: 1, text: `${links} links — fewer links look less promotional` });
  if (/href\s*=\s*["']https?:\/\/(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly)\//i.test(html)) issues.push({ weight: 1.5, text: "Public URL shorteners (bit.ly etc.) are a strong spam signal" });
  if (/href\s*=\s*["']https?:\/\/\d+\.\d+\.\d+\.\d+/i.test(html)) issues.push({ weight: 2, text: "Links to raw IP addresses" });
  const imgs = (html.match(/<img\b/gi) ?? []).length;
  if (imgs > 0 && text.length < 200) issues.push({ weight: 1.5, text: "Mostly images, very little text — add more text" });
  if (text.length < 40 && imgs === 0) issues.push({ weight: 1, text: "Very short message" });
  if (/<form\b|<script\b|javascript:/i.test(html)) issues.push({ weight: 2.5, text: "Forms or scripts in the email are blocked by most clients and flagged" });
  if (/display\s*:\s*none|font-size\s*:\s*[01]px/i.test(html.replace(/<img[^>]*>/gi, ""))) issues.push({ weight: 1, text: "Hidden text (display:none / tiny fonts)" });
  if (!/\{\{\s*unsubscribe_url\s*\}\}/i.test(html)) issues.push({ weight: 0, text: "No {{unsubscribe_url}} — an unsubscribe footer will be added automatically" });

  const score = Math.min(10, Math.round(issues.reduce((n, i) => n + i.weight, 0) * 10) / 10);
  return { score, level: score < 2.5 ? "good" : score < 5 ? "ok" : "risky", issues };
}
