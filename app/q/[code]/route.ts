import { cols } from "@/lib/db";
import { recordScan, validCode } from "@/lib/qr";
import { scanResponse } from "@/lib/qrTypes";

/** Public: what a scanned QR code opens. Records the scan, then responds according to the code's type. */
export async function GET(req: Request, ctx: RouteContext<"/q/[code]">) {
  const { code } = await ctx.params;
  const qr = validCode(code) ? await (await cols()).qrcodes.findOne({ code }, { projection: { logo: 0 } }) : null;
  if (!qr) return page(404, "QR code not found", "This QR code doesn't exist or has been deleted.");
  if (!qr.active) return page(410, "QR code paused", "The owner of this QR code has paused it. Please try again later.");

  await recordScan(qr, req);
  return scanResponse(qr, req.headers.get("user-agent") ?? "");
}

function page(status: number, title: string, text: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#f6f7fb;color:#18181b}
main{max-width:22rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}p{color:#71717a;margin:0}
@media (prefers-color-scheme:dark){body{background:#09090b;color:#ededed}}</style></head>
<body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
