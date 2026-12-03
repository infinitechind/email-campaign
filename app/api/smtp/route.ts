import { requireUser } from "@/lib/auth";
import { cols, DEFAULT_BATCH_PAUSE_SEC, DEFAULT_BATCH_SIZE, getSmtp, smtpOut } from "@/lib/db";
import { kick } from "@/lib/queue";

export async function GET() {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const cfg = await getSmtp(user.ws);
  return Response.json(cfg ? smtpOut(cfg) : null);
}

export async function PUT(req: Request) {
  const user = await requireUser("admin");
  if (user instanceof Response) return user;
  const b = await req.json();
  if (!b.host || !b.port || !b.from_email) {
    return Response.json({ error: "Host, port and from email are required" }, { status: 400 });
  }
  const existing = await getSmtp(user.ws);
  await (await cols()).smtp.updateOne(
    { _id: user.ws },
    {
      $set: {
        host: String(b.host).trim(),
        port: Number(b.port),
        secure: !!b.secure,
        username: String(b.username ?? "").trim(),
        // Empty password field means "keep the saved one".
        password: b.password ? String(b.password) : (existing?.password ?? ""),
        fromName: String(b.from_name ?? "").trim(),
        fromEmail: String(b.from_email).trim(),
        delayMs: Math.max(0, Number(b.delay_ms ?? 1000)),
        batchSize: Math.max(0, Math.floor(Number(b.batch_size ?? DEFAULT_BATCH_SIZE)) || 0),
        batchMode: b.batch_mode === "bcc" ? "bcc" : "individual",
        batchPauseSec: Math.max(0, Math.floor(Number(b.batch_pause_sec ?? DEFAULT_BATCH_PAUSE_SEC)) || 0),
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
  kick(); // queued emails may have been waiting for SMTP config
  return Response.json({ ok: true });
}
