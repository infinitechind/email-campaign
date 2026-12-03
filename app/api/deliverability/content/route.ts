import { requireUser } from "@/lib/auth";
import { checkContent } from "@/lib/deliverability";

/** POST { subject, body } → spam-risk score with notes. */
export async function POST(req: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const b = (await req.json().catch(() => ({}))) as { subject?: string; body?: string };
  return Response.json(checkContent(String(b.subject ?? "").slice(0, 1000), String(b.body ?? "").slice(0, 500_000)));
}
