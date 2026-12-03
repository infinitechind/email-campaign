import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import GoogleButton from "./GoogleButton";
import LoginError from "./LoginError";

export const metadata: Metadata = { title: "Sign in · Bulk Mailer" };

export default function LoginPage() {
  return (
    <main className="relative flex min-h-screen w-full items-center justify-center overflow-hidden px-4 py-12">
      {/* soft background accents */}
      <div className="pointer-events-none absolute -top-40 -left-40 h-96 w-96 rounded-full bg-indigo-400/20 blur-3xl" />
      <div className="pointer-events-none absolute -right-40 -bottom-40 h-96 w-96 rounded-full bg-violet-400/20 blur-3xl" />

      <div className="animate-pop-in relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <Link href="/" aria-label="Back to home" className="mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-500/30">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6" aria-hidden>
              <path d="M4 6h16v12H4zM4 7l8 6 8-6" />
            </svg>
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">Welcome to Bulk Mailer</h1>
          <p className="mt-1.5 text-sm text-zinc-500">Sign in or create your account to send personalised email campaigns.</p>
        </div>

        <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-xl shadow-zinc-900/5 dark:border-zinc-800 dark:bg-zinc-950">
          <Suspense>
            <LoginError />
          </Suspense>

          <Suspense fallback={<GoogleButton />}>
            <GoogleButton withNext />
          </Suspense>

          <ul className="mt-6 space-y-2 border-t border-zinc-100 pt-5 text-xs text-zinc-500 dark:border-zinc-800">
            <li className="flex gap-2">
              <Check /> New here? Signing in creates your account automatically.
            </li>
            <li className="flex gap-2">
              <Check /> Your SMTP settings, templates and campaigns are private to you.
            </li>
          </ul>
        </div>
      </div>
    </main>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-500" aria-hidden>
      <path d="M5 12l5 5L20 7" />
    </svg>
  );
}
