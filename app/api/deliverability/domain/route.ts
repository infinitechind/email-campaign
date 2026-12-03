import { requireUser } from "@/lib/auth";
import { getSmtp } from "@/lib/db";
import { checkDomain } from "@/lib/deliverability";

/** GET ?domain=&selector= — defaults to the domain of the workspace's From address. */
export async function GET(req: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const sp = new URL(req.url).searchParams;
  let domain = (sp.get("domain") ?? "").trim().toLowerCase();
  if (!domain) domain = (await getSmtp(user.ws))?.fromEmail.split("@")[1]?.toLowerCase() ?? "";
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) return Response.json({ error: "Enter a domain like example.com (or configure SMTP first)" }, { status: 400 });
  const selector = sp.get("selector")?.trim().replace(/[^a-z0-9._-]/gi, "") || null;
  return Response.json(await checkDomain(domain, selector));
}
