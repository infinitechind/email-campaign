import { recordEvent } from "@/lib/events";
import { readClickToken, resolveClick } from "@/lib/mailer";

/** Tracked link in a campaign email: record the click, then redirect to the original URL. */
export async function GET(req: Request, ctx: RouteContext<"/c/[token]">) {
  const t = await readClickToken((await ctx.params).token);
  const hit = t ? await resolveClick(t.emailId, t.index) : null;
  if (!hit) return new Response("This link is invalid or has expired.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  await recordEvent("click", hit.email, hit.campaign, req, hit.url);
  return new Response(null, { status: 302, headers: { Location: hit.url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
