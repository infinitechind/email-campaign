import { cols } from "@/lib/db";
import { readEmailToken } from "@/lib/mailer";
import { suppress } from "@/lib/suppress";
import { emit } from "@/lib/webhooks";

/**
 * Unsubscribe link. GET shows a confirmation page (mail scanners prefetch links, so GET never unsubscribes);
 * POST unsubscribes — both from that page and as RFC 8058 one-click from the List-Unsubscribe header.
 */
export async function GET(_req: Request, ctx: RouteContext<"/u/[token]">) {
  const { token } = await ctx.params;
  const found = await lookup(token);
  if (!found) return page(404, "Link not valid", "This unsubscribe link is invalid. If you keep receiving emails, reply to one and ask to be removed.");
  const { email, wsName, already } = found;
  if (already) return page(200, "You're unsubscribed", `${mask(email)} won't receive further emails from ${wsName}.`);
  return page(
    200,
    "Unsubscribe?",
    `Stop emails from ${wsName} to ${mask(email)}.`,
    `<form method="post"><button type="submit">Unsubscribe</button></form>`,
  );
}

export async function POST(_req: Request, ctx: RouteContext<"/u/[token]">) {
  const { token } = await ctx.params;
  const found = await lookup(token);
  if (!found) return page(404, "Link not valid", "This unsubscribe link is invalid.");
  if (!found.already) {
    await suppress(found.ws, found.email, "unsubscribed", "link");
    emit(found.ws, "email.unsubscribed", { emailId: found.emailId, campaignId: found.campaignId, to: found.email });
  }
  return page(200, "You're unsubscribed", `${mask(found.email)} won't receive further emails from ${found.wsName}.`);
}

async function lookup(token: string) {
  const id = await readEmailToken("unsub", token);
  if (!id) return null;
  const { emails, workspaces, suppressions } = await cols();
  const e = await emails.findOne({ _id: id }, { projection: { to: 1, userId: 1, campaignId: 1 } });
  if (!e?.userId) return null;
  const ws = await workspaces.findOne({ _id: e.userId }, { projection: { name: 1 } });
  const already = !!(await suppressions.findOne({ workspaceId: e.userId, email: e.to.toLowerCase() }));
  return { ws: e.userId, email: e.to, wsName: ws?.name ?? "this sender", already, emailId: id.toHexString(), campaignId: e.campaignId.toHexString() };
}

/** a***@example.com — the page is reachable by anyone holding the link, so don't show the full address. */
const mask = (e: string) => e.replace(/^(.)[^@]*(@.*)$/, "$1***$2");
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function page(status: number, title: string, text: string, form = "") {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#f6f7fb;color:#18181b}main{max-width:24rem;padding:2rem;text-align:center}h1{font-size:1.3rem;margin:0 0 .5rem}p{color:#71717a}
button{margin-top:1rem;font:inherit;font-weight:600;color:#fff;background:#4f46e5;border:0;border-radius:.6rem;padding:.65rem 1.4rem;cursor:pointer}button:hover{background:#4338ca}
@media (prefers-color-scheme:dark){body{background:#09090b;color:#ededed}}</style>
<main><h1>${esc(title)}</h1><p>${esc(text)}</p>${form}</main></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } },
  );
}
