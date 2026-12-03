import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "be_session"; // keep in sync with lib/auth.ts

/** Paths that work without signing in (and on custom short-link domains). */
const PUBLIC_SHORT = /^\/(q|c|o|u)\//; // QR scans, email click / open tracking, unsubscribe

/**
 * Optimistic auth gate: only checks that a session cookie (or API key header) exists — no DB access here.
 * Every API route still validates the session / key itself via requireUser().
 */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Custom short-link domains (go.brand.com) only serve short links; everything else goes to the main app.
  const app = process.env.APP_URL ? new URL(process.env.APP_URL) : null;
  const host = req.headers.get("host")?.toLowerCase();
  if (app && host && host !== app.host.toLowerCase() && !PUBLIC_SHORT.test(pathname) && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) {
    return NextResponse.redirect(new URL(pathname === "/" ? "/" : pathname + req.nextUrl.search, app));
  }
  if (PUBLIC_SHORT.test(pathname) || pathname === "/") return NextResponse.next();

  const hasSession = req.cookies.has(SESSION_COOKIE);
  if (pathname === "/login") {
    return hasSession ? NextResponse.redirect(new URL("/dashboard", req.url)) : NextResponse.next();
  }
  if (hasSession) return NextResponse.next();
  if (pathname.startsWith("/api/")) {
    if (/^Bearer\s+bm_live_/.test(req.headers.get("authorization") ?? "")) return NextResponse.next();
    return Response.json({ error: "Please sign in" }, { status: 401 });
  }
  const login = new URL("/login", req.url);
  if (pathname.startsWith("/invite/")) login.searchParams.set("next", pathname);
  return NextResponse.redirect(login);
}

export const config = {
  // Everything except auth endpoints, inbound webhooks, Next internals and static files.
  matcher: ["/((?!api/auth|api/hooks|api/billing/webhook|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|ico|webp)$).*)"],
};
