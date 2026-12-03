import { hasDatabase, noDatabase } from "@/lib/db"
import { purgeTraces } from "@/lib/weekly/verify"

// Vercel calls this once a day (vercel.json) with `Authorization: Bearer $CRON_SECRET`.
// It only deletes what the privacy page says is already gone, but it still answers only to
// the scheduler.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ ok: false, error: "This runs on a schedule, not on request." }, { status: 401 })
  }
  if (!hasDatabase()) return noDatabase("It holds no swing traces, so there's nothing to delete.")
  return Response.json({ ok: true, deleted: await purgeTraces() })
}
