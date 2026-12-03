import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Bulk Mailer — personalised email campaigns through your own SMTP",
  description:
    "Write templates with {{placeholders}}, upload a CSV and send personalised email one by one through your own SMTP server — with a reliable queue, one-click retries and downloadable reports.",
};

/* ------------------------------------------------------------------ icons */

const paths: Record<string, ReactNode> = {
  mail: <path d="M4 6h16v12H4zM4 7l8 6 8-6" />,
  server: (
    <>
      <rect x="4" y="4" width="16" height="7" rx="1.5" />
      <rect x="4" y="13" width="16" height="7" rx="1.5" />
      <path d="M8 7.5h.01M8 16.5h.01" />
    </>
  ),
  template: (
    <>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M15 3v4h4M9 12h7M9 16h5" />
    </>
  ),
  upload: <path d="M12 16V4m0 0l-4 4m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" />,
  queue: <path d="M4 6h16M4 12h16M4 18h10" />,
  retry: <path d="M4 12a8 8 0 0114-5.3L20 9M20 4v5h-5M20 12a8 8 0 01-14 5.3L4 15M4 20v-5h5" />,
  report: (
    <>
      <path d="M6 3h12v18H6z" />
      <path d="M9 16v-3M12 16v-6M15 16v-4" />
    </>
  ),
  flask: <path d="M9 3h6M10 3v6l-5 9a2 2 0 001.7 3h10.6a2 2 0 001.7-3l-5-9V3M7.5 15h9" />,
  reply: <path d="M10 8L4 13l6 5M4 13h11a5 5 0 015 5v1" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 018 0v4" />
    </>
  ),
  check: <path d="M5 12l5 5L20 7" />,
  qr: <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18h2v2M18 18h2v2h-2" />,
  arrow: <path d="M5 12h14m-6-6l6 6-6 6" />,
};

function Icon({ name, className = "h-5 w-5" }: { name: keyof typeof paths; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {paths[name]}
    </svg>
  );
}

function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-500/30">
        <Icon name="mail" className="h-5 w-5" />
      </span>
      <span className="font-semibold tracking-tight">Bulk Mailer</span>
    </span>
  );
}

/* ------------------------------------------------------------------ content */

const features: { icon: keyof typeof paths; title: string; text: string }[] = [
  { icon: "server", title: "Your own SMTP", text: "Connect Gmail, Outlook, SendGrid, Mailgun or any SMTP server. Test the connection before you send, and set a delay between emails to stay inside provider limits." },
  { icon: "template", title: "Templates with placeholders", text: "Write subject and body once, drop in {{name}} or any CSV column, and see a live desktop and mobile preview as you type." },
  { icon: "upload", title: "CSV upload", text: "Drag in a CSV with an email column. Duplicates are removed and invalid addresses are flagged before anything is sent." },
  { icon: "queue", title: "Reliable queue", text: "Emails go out one at a time from a persistent queue. Pause and resume any campaign; a server restart picks up where it left off." },
  { icon: "retry", title: "One-click retry", text: "See exactly which addresses failed and why, then retry a single email or every failure in a campaign." },
  { icon: "report", title: "Detailed reports", text: "Download a CSV per campaign — all, sent or failed — with status, attempts, timestamps, errors and your original columns." },
  { icon: "flask", title: "Send a test first", text: "Send any template to yourself with sample data before it reaches your list, so nothing goes out with a broken placeholder." },
  { icon: "reply", title: "Reply-To per campaign", text: "Send from one address and collect replies at another — set a Reply-To on each campaign." },
  { icon: "qr", title: "QR codes with analytics", text: "Generate dynamic QR codes in your colors, change the destination after printing, and watch scans live — by day, hour, device, OS, browser and country — with a CSV report." },
  { icon: "lock", title: "Private workspace", text: "Sign in with Google. Your SMTP settings, templates and campaigns are visible only to you, and your SMTP password is never sent back to the browser." },
];

const steps = [
  { title: "Connect SMTP", text: "Enter your server details or pick a preset, then send a test message to confirm it works." },
  { title: "Write a template", text: "Personalise with {{placeholders}} that match your CSV columns, and preview it live." },
  { title: "Upload & send", text: "Upload your recipients, review the count, and launch. Track progress, retry failures and download the report." },
];

/**
 * Pricing shown on the landing page. Edit freely — these are display-only:
 * the app does not bill or enforce these limits yet.
 */
const plans: { name: string; price: string; period: string; blurb: string; cta: string; featured?: boolean; items: string[] }[] = [
  {
    name: "Free",
    price: "$0",
    period: "forever",
    blurb: "For trying things out and small lists.",
    cta: "Start for free",
    items: ["500 emails / month", "1 SMTP connection", "Unlimited templates", "Test emails & live preview", "CSV reports"],
  },
  {
    name: "Pro",
    price: "$19",
    period: "per month",
    blurb: "For regular newsletters and outreach.",
    cta: "Start with Pro",
    featured: true,
    items: ["25,000 emails / month", "Everything in Free", "Pause, resume & bulk retry", "Reply-To per campaign", "Priority email support"],
  },
  {
    name: "Business",
    price: "$49",
    period: "per month",
    blurb: "For teams sending at volume.",
    cta: "Start with Business",
    items: ["100,000 emails / month", "Everything in Pro", "Custom sending delay", "Full delivery history", "Dedicated support"],
  },
];

const faqs = [
  { q: "Which email providers work?", a: "Any provider that offers SMTP — Gmail and Google Workspace (with an app password), Outlook / Microsoft 365, Zoho, SendGrid, Mailgun, Amazon SES and your own mail server." },
  { q: "What should my CSV look like?", a: "A header row with an email column. Every other column (name, company, plan…) becomes a placeholder you can use in the subject and body, like {{name}}." },
  { q: "Why one email at a time?", a: "Sending sequentially with a configurable delay keeps you within your provider's rate limits and makes every result traceable — each recipient gets their own status and error message." },
  { q: "What happens if an email fails?", a: "It's marked failed with the server's error. Fix the cause, then retry that one address or all failures in the campaign — already-sent emails are never sent twice." },
];

/* ------------------------------------------------------------------ page */

export default function Landing() {
  return (
    <div className="relative w-full overflow-x-clip">
      {/* background accents */}
      <div className="pointer-events-none absolute -top-48 left-1/2 h-[36rem] w-[60rem] -translate-x-1/2 rounded-full bg-gradient-to-br from-indigo-400/25 via-violet-400/20 to-transparent blur-3xl" />

      {/* nav */}
      <header className="sticky top-0 z-40 border-b border-zinc-200/60 bg-[var(--background)]/75 backdrop-blur-xl dark:border-zinc-800/60">
        <nav className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" aria-label="Bulk Mailer home">
            <Logo />
          </Link>
          <div className="hidden items-center gap-7 text-sm text-zinc-600 md:flex dark:text-zinc-400">
            <a href="#features" className="transition hover:text-zinc-900 dark:hover:text-white">Features</a>
            <a href="#how" className="transition hover:text-zinc-900 dark:hover:text-white">How it works</a>
            <a href="#pricing" className="transition hover:text-zinc-900 dark:hover:text-white">Pricing</a>
            <a href="#faq" className="transition hover:text-zinc-900 dark:hover:text-white">FAQ</a>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/login" className="hidden rounded-lg px-3 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 sm:block dark:text-zinc-300 dark:hover:bg-zinc-900">
              Sign in
            </Link>
            <PrimaryCta small>Get started</PrimaryCta>
          </div>
        </nav>
      </header>

      <main>
        {/* hero */}
        <section className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 pt-16 pb-20 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:pt-24 lg:pb-28">
          <div className="animate-pop-in">
            <span className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 dark:border-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-300">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
              Free to start · sign in with Google
            </span>
            <h1 className="mt-5 text-4xl font-semibold tracking-tight text-balance sm:text-5xl lg:text-[3.4rem] lg:leading-[1.05]">
              Personal emails,{" "}
              <span className="bg-gradient-to-r from-indigo-600 to-violet-600 bg-clip-text text-transparent dark:from-indigo-400 dark:to-violet-400">sent in bulk.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg text-pretty text-zinc-600 dark:text-zinc-400">
              Write a template, upload a CSV and send a personalised email to every recipient through your own SMTP server — one at a time, with a queue you can pause, retry and report on.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <PrimaryCta>Start sending</PrimaryCta>
              <a href="#how" className="inline-flex items-center justify-center rounded-xl border border-zinc-300 bg-white px-5 py-3 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800">
                See how it works
              </a>
            </div>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-zinc-500">
              {["Any SMTP provider", "Free plan available", "Per-email status"].map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <Icon name="check" className="h-4 w-4 text-emerald-500" />
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <HeroMockup />
        </section>

        {/* features */}
        <section id="features" className="scroll-mt-20 border-t border-zinc-200/70 bg-white/60 py-20 dark:border-zinc-800/70 dark:bg-zinc-950/40">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHead eyebrow="Features" title="Everything a campaign needs — nothing it doesn't" text="From the first test email to the final report, every step is built in." />
            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {features.map((f) => (
                <div key={f.title} className="group rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-xs transition hover:-translate-y-0.5 hover:shadow-lg hover:shadow-zinc-900/5 dark:border-zinc-800 dark:bg-zinc-900/60">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-indigo-50 text-indigo-600 transition group-hover:bg-indigo-600 group-hover:text-white dark:bg-indigo-950 dark:text-indigo-300">
                    <Icon name={f.icon} />
                  </span>
                  <h3 className="mt-4 font-semibold">{f.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">{f.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* how it works */}
        <section id="how" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-20 sm:px-6">
          <SectionHead eyebrow="How it works" title="From CSV to inbox in three steps" />
          <ol className="mt-12 grid gap-6 md:grid-cols-3">
            {steps.map((s, i) => (
              <li key={s.title} className="relative rounded-2xl border border-zinc-200/80 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900/60">
                <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 text-sm font-semibold text-white shadow-md shadow-indigo-500/30">
                  {i + 1}
                </span>
                <h3 className="mt-4 font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">{s.text}</p>
              </li>
            ))}
          </ol>

          {/* CSV → email illustration */}
          <div className="mt-10 grid items-center gap-4 rounded-2xl border border-zinc-200/80 bg-white p-5 sm:p-6 md:grid-cols-[1fr_auto_1fr] dark:border-zinc-800 dark:bg-zinc-900/60">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[18rem] font-mono text-xs">
                <thead className="text-zinc-500">
                  <tr className="border-b border-zinc-200 dark:border-zinc-800">
                    <th className="py-1.5 pr-3 text-left font-medium">email</th>
                    <th className="py-1.5 pr-3 text-left font-medium">name</th>
                    <th className="py-1.5 text-left font-medium">plan</th>
                  </tr>
                </thead>
                <tbody className="text-zinc-700 dark:text-zinc-300">
                  {[["ana@example.com", "Ana", "Pro"], ["raj@example.com", "Raj", "Team"], ["li@example.com", "Li", "Pro"]].map((r) => (
                    <tr key={r[0]} className="border-b border-zinc-100 last:border-0 dark:border-zinc-800/60">
                      {r.map((c) => (
                        <td key={c} className="py-1.5 pr-3">{c}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <span className="mx-auto grid h-9 w-9 rotate-90 place-items-center rounded-full bg-zinc-100 text-zinc-500 md:rotate-0 dark:bg-zinc-800">
              <Icon name="arrow" className="h-4 w-4" />
            </span>
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm dark:border-zinc-800 dark:bg-zinc-950">
              <p className="text-xs text-zinc-500">To: ana@example.com</p>
              <p className="mt-1 font-medium">Welcome aboard, <Hl>Ana</Hl>!</p>
              <p className="mt-2 text-zinc-600 dark:text-zinc-400">
                Hi <Hl>Ana</Hl>, thanks for choosing the <Hl>Pro</Hl> plan…
              </p>
            </div>
          </div>
        </section>

        {/* pricing */}
        <section id="pricing" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-20 sm:px-6">
          <SectionHead eyebrow="Pricing" title="Simple pricing that grows with your list" text="Start free. Upgrade when you need to send more. Cancel anytime." />
          <div className="mt-12 grid items-start gap-6 lg:grid-cols-3">
            {plans.map((p) => (
              <div
                key={p.name}
                className={`relative flex h-full flex-col rounded-2xl border bg-white p-7 dark:bg-zinc-900/60 ${
                  p.featured
                    ? "border-indigo-500 shadow-xl shadow-indigo-600/15 ring-1 ring-indigo-500 lg:-translate-y-2"
                    : "border-zinc-200/80 dark:border-zinc-800"
                }`}
              >
                {p.featured && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 px-3 py-1 text-xs font-semibold text-white shadow-md">
                    Most popular
                  </span>
                )}
                <h3 className="font-semibold">{p.name}</h3>
                <p className="mt-1 text-sm text-zinc-500">{p.blurb}</p>
                <p className="mt-6 flex items-baseline gap-1.5">
                  <span className="text-4xl font-semibold tracking-tight">{p.price}</span>
                  <span className="text-sm text-zinc-500">{p.period}</span>
                </p>
                <Link
                  href="/dashboard"
                  className={`mt-6 inline-flex items-center justify-center rounded-xl px-4 py-2.5 text-sm font-semibold transition active:scale-[0.99] ${
                    p.featured
                      ? "bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-600/25 hover:brightness-110"
                      : "border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  {p.cta}
                </Link>
                <ul className="mt-7 space-y-3 border-t border-zinc-100 pt-6 text-sm dark:border-zinc-800">
                  {p.items.map((it) => (
                    <li key={it} className="flex gap-2.5 text-zinc-700 dark:text-zinc-300">
                      <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                      {it}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-8 text-center text-sm text-zinc-500">
            Emails are sent through your own SMTP server, so your provider&apos;s own sending limits still apply.
          </p>
        </section>

        {/* faq */}
        <section id="faq" className="scroll-mt-20 border-t border-zinc-200/70 bg-white/60 py-20 dark:border-zinc-800/70 dark:bg-zinc-950/40">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <SectionHead eyebrow="FAQ" title="Questions, answered" />
            <div className="mt-10 divide-y divide-zinc-200 rounded-2xl border border-zinc-200/80 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900/60">
              {faqs.map((f) => (
                <details key={f.q} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
                    {f.q}
                    <span className="text-xl leading-none text-zinc-400 transition group-open:rotate-45">+</span>
                  </summary>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* final cta */}
        <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-600 to-violet-700 px-6 py-14 text-center text-white shadow-2xl shadow-indigo-600/25 sm:px-12">
            <div className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-white/10 blur-2xl" />
            <h2 className="relative text-3xl font-semibold tracking-tight text-balance sm:text-4xl">Ready to send your first campaign?</h2>
            <p className="relative mx-auto mt-3 max-w-xl text-indigo-100">Sign in with Google — your account is created automatically. Connect SMTP and you&apos;re ready in minutes.</p>
            <Link href="/dashboard" className="relative mt-8 inline-flex items-center gap-2 rounded-xl bg-white px-6 py-3 text-sm font-semibold text-indigo-700 shadow-lg transition hover:bg-indigo-50 active:scale-[0.99]">
              Get started free <Icon name="arrow" className="h-4 w-4" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-200/70 dark:border-zinc-800/70">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-sm text-zinc-500 sm:flex-row sm:px-6">
          <Logo />
          <p>Bulk Mailer · Send responsibly — only email people who expect to hear from you.</p>
        </div>
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------------ pieces */

/** Signed-in visitors land in the app; everyone else is sent to sign-in by the proxy. */
function PrimaryCta({ children, small }: { children: ReactNode; small?: boolean }) {
  return (
    <Link
      href="/dashboard"
      className={`inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 font-semibold text-white shadow-lg shadow-indigo-600/25 transition hover:brightness-110 active:scale-[0.99] ${small ? "px-4 py-2 text-sm" : "px-5 py-3 text-sm"}`}
    >
      {children}
      <Icon name="arrow" className="h-4 w-4" />
    </Link>
  );
}

function SectionHead({ eyebrow, title, text }: { eyebrow: string; title: string; text?: string }) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <p className="text-sm font-semibold text-indigo-600 dark:text-indigo-400">{eyebrow}</p>
      <h2 className="mt-2 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{title}</h2>
      {text && <p className="mt-3 text-zinc-600 dark:text-zinc-400">{text}</p>}
    </div>
  );
}

function Hl({ children }: { children: ReactNode }) {
  return <span className="rounded bg-indigo-100 px-1 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">{children}</span>;
}

/** Static illustration of a campaign in progress (sample data, not live). */
function HeroMockup() {
  const rows: { to: string; status: "sent" | "sending" | "failed" | "pending" }[] = [
    { to: "ana@example.com", status: "sent" },
    { to: "raj@example.com", status: "sent" },
    { to: "li@example.com", status: "sending" },
    { to: "sam@example", status: "failed" },
    { to: "noor@example.com", status: "pending" },
  ];
  const badge = {
    sent: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
    sending: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300",
    failed: "bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300",
    pending: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400",
  };
  return (
    <div className="animate-pop-in relative" aria-hidden>
      <div className="absolute -inset-4 rounded-[2rem] bg-gradient-to-br from-indigo-500/20 to-violet-500/20 blur-2xl" />
      <div className="relative overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-2xl shadow-zinc-900/10 dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-center gap-1.5 border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
          <span className="ml-3 text-xs text-zinc-400">Campaigns</span>
        </div>
        <div className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold">November newsletter</p>
              <p className="text-xs text-zinc-500">Hi {"{{name}}"}, here&apos;s what&apos;s new…</p>
            </div>
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">Sending</span>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            {[["1,248", "Sent", "text-emerald-600"], ["3", "Failed", "text-rose-600"], ["749", "Queued", "text-zinc-700 dark:text-zinc-300"]].map(([n, l, c]) => (
              <div key={l} className="rounded-xl bg-zinc-50 py-2.5 dark:bg-zinc-900">
                <p className={`text-lg font-semibold ${c}`}>{n}</p>
                <p className="text-[11px] text-zinc-500">{l}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div className="h-full w-[62%] rounded-full bg-gradient-to-r from-indigo-500 to-violet-500" />
          </div>
          <ul className="mt-4 divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
            {rows.map((r) => (
              <li key={r.to} className="flex items-center justify-between gap-3 py-2">
                <span className="truncate font-mono text-xs text-zinc-600 dark:text-zinc-400">{r.to}</span>
                <span className="flex items-center gap-2">
                  {r.status === "failed" && <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400">Retry</span>}
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${badge[r.status]}`}>{r.status}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
