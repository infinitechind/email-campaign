import { requireUser } from "@/lib/auth";
import { cols, oid } from "@/lib/db";

/** GET /api/qr/:id/logo?v=<version> — the owner's centre image (PNG). Versioned URL, so it caches indefinitely. */
export async function GET(_req: Request, ctx: RouteContext<"/api/qr/[id]/logo">) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const qr = id ? await (await cols()).qrcodes.findOne({ _id: id, userId: user.ws }, { projection: { logo: 1 } }) : null;
  if (!qr?.logo) return Response.json({ error: "No logo" }, { status: 404 });
  return new Response(new Uint8Array(qr.logo.buffer), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
