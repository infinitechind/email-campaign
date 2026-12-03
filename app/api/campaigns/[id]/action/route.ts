import { requireUser } from "@/lib/auth";
import { cols, oid } from "@/lib/db";
import { kick, pickWinner, releaseCampaign } from "@/lib/queue";
import { audit } from "@/lib/workspace";

/** { action: "send_now" } — release a scheduled campaign now. { action: "pick_winner", variant? } — end an A/B test early. */
export async function POST(req: Request, ctx: RouteContext<"/api/campaigns/[id]/action">) {
  const user = await requireUser("editor");
  if (user instanceof Response) return user;
  const id = oid((await ctx.params).id);
  const b = (await req.json().catch(() => ({}))) as { action?: string; variant?: number };
  const { campaigns, emails } = await cols();
  const c = id ? await campaigns.findOne({ _id: id, userId: user.ws }) : null;
  if (!c) return Response.json({ error: "Campaign not found" }, { status: 404 });

  if (b.action === "send_now") {
    const r = await campaigns.updateOne({ _id: c._id, released: { $ne: true } }, { $set: { released: true, scheduledAt: new Date() } });
    if (!r.modifiedCount) return Response.json({ error: "This campaign is already sending" }, { status: 409 });
    await releaseCampaign(c);
    await audit(user.ws, user._id, "campaign.sent_now", c.name);
    kick();
    return Response.json({ ok: true });
  }
  if (b.action === "pick_winner") {
    if (!c.ab) return Response.json({ error: "This campaign has no A/B test" }, { status: 400 });
    if (c.ab.winner != null) return Response.json({ error: "A winner was already picked" }, { status: 409 });
    if (c.released === false) return Response.json({ error: "The test hasn't started yet" }, { status: 409 });
    const winner = Number.isInteger(b.variant) && b.variant! >= 0 && b.variant! < c.ab.subjects.length ? b.variant! : await pickWinner(c);
    const now = new Date();
    const set = await campaigns.updateOne({ _id: c._id, "ab.winner": null }, { $set: { "ab.winner": winner, "ab.decidedAt": now } });
    if (!set.modifiedCount) return Response.json({ error: "A winner was already picked" }, { status: 409 });
    await emails.updateMany({ campaignId: c._id, hold: true }, { $set: { hold: false, variant: winner, paused: !!c.paused, updatedAt: now } });
    await audit(user.ws, user._id, "campaign.ab_winner", c.name, { winner });
    kick();
    return Response.json({ ok: true, winner });
  }
  return Response.json({ error: "Unknown action" }, { status: 400 });
}
