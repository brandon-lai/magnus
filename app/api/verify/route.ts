import { hasDatabase, NO_DATABASE } from "@/lib/db"
import { readJson } from "@/lib/server/players"
import { MAX_ROUND_BYTES, verifyRound, type RoundBody } from "@/lib/weekly/verify"

/**
 * Check a weekly round without posting it: re-simulate it with the same wasm the browser
 * ran and say what the swings scored. Posting is /api/leaderboard, which runs this check
 * again rather than trusting an earlier answer.
 */
export async function POST(req: Request) {
  const read = await readJson<RoundBody>(req, MAX_ROUND_BYTES)
  if ("error" in read) {
    const error = read.status === 413 ? "That round is too large to be a real one." : "Send JSON: { trace, claimed, fingerprint }."
    return Response.json({ ok: false, error }, { status: read.status })
  }
  const checked = await verifyRound(read.body)
  if ("error" in checked) return Response.json({ ok: false, error: checked.error }, { status: checked.status })
  const { verdict } = checked
  const leaderboard = hasDatabase()
    ? { saved: false, reason: "Checked only. Post it with your player key to put it on the board." }
    : { saved: false, reason: `${NO_DATABASE} Your round was still checked; nothing was kept.` }
  return Response.json({ ...verdict, leaderboard }, { status: verdict.ok ? 200 : 422 })
}
