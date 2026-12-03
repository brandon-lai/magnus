import { COURSES } from "@/lib/courses"
import { hasDatabase, NO_DATABASE } from "@/lib/db"
import { SimError } from "@/lib/sim/wasm"
import { serverSim, today } from "@/lib/sim/server"

// A nine-hole trace is about 200 KB; anything near this is not a round.
const MAX_BYTES = 2_000_000

type Verdict = { ok: boolean; reasons: string[]; week: string } & Record<string, unknown>

function refuse(status: number, error: string) {
  return Response.json({ ok: false, error }, { status })
}

/**
 * Re-simulate a weekly round with the same wasm the browser ran. The score returned is
 * the one the swings produce on the server, never the one the client sends.
 */
export async function POST(req: Request) {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return refuse(413, "That round is too large to be a real one.")
  let body: { trace?: unknown; claimed?: unknown; fingerprint?: unknown }
  try {
    const text = await req.text()
    if (text.length > MAX_BYTES) return refuse(413, "That round is too large to be a real one.")
    body = JSON.parse(text)
  } catch {
    return refuse(400, "Send JSON: { trace, claimed, fingerprint }.")
  }
  if (!body || typeof body !== "object" || !body.trace) return refuse(400, "Send JSON: { trace, claimed, fingerprint }.")

  const sim = await serverSim()
  const days = today()
  const check = (d: number) =>
    sim.call<Verdict>({ cmd: "verify", courses: COURSES, days: d, trace: body.trace, claimed: body.claimed ?? null, fingerprint: body.fingerprint ?? null })
  let verdict: Verdict
  try {
    verdict = check(days)
    // A round begun before Monday 00:00 UTC still counts for the week it was started in.
    if (!verdict.ok && verdict.reasons.some((r) => r.includes("this week"))) {
      const before = check(days - 1)
      if (before.week !== verdict.week && before.ok) verdict = before
    }
  } catch (e) {
    if (e instanceof SimError || e instanceof SyntaxError) return refuse(400, `That isn't a round the sim can read: ${e.message}`)
    throw e
  }
  const stored = { saved: false, reason: hasDatabase ? "Verified only. Submit to /api/leaderboard to post the score." : NO_DATABASE }
  return Response.json({ ...verdict, leaderboard: stored }, { status: verdict.ok ? 200 : 422 })
}
