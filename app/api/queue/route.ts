import { requireUser } from "@/lib/auth";
import { DEFAULT_BATCH_PAUSE_SEC, DEFAULT_BATCH_SIZE, getSmtp } from "@/lib/db";
import { batchStatus } from "@/lib/queue";

/** Live batch-sending state for the current workspace (kept in the queue worker's memory). */
export async function GET() {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const cfg = await getSmtp(user.ws);
  const { inBatch, resumeInMs } = batchStatus(user.ws);
  return Response.json({
    batch_size: cfg?.batchSize ?? DEFAULT_BATCH_SIZE,
    batch_pause_sec: cfg?.batchPauseSec ?? DEFAULT_BATCH_PAUSE_SEC,
    batch_mode: cfg?.batchMode ?? "individual",
    in_batch: inBatch,
    resume_in_ms: resumeInMs,
  });
}
