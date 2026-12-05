// The weekly round check, shared by /api/verify (check only) and /api/leaderboard (check,
// then post). It re-simulates the round with the same wasm the browser ran, so the score is
// the one the swings produce on the server, never the one the client sends.
import { COURSES } from "@/lib/courses"
import { db } from "@/lib/db"
import { SimError } from "@/lib/sim/wasm"
import { serverSim, today } from "@/lib/sim/server"

// A nine-hole trace is about 200 KB; anything near this is not a round.
export const MAX_ROUND_BYTES = 2_000_000

export type RoundBody = { trace?: unknown; claimed?: unknown; fingerprint?: unknown }

export type Verdict = {
  ok: boolean
  reasons: string[]
  week: string
  card: { holes: number[]; pars: number[]; scores: number[] }
  total: number
  to_par: number
  complete: boolean
  fingerprint: string
} & Record<string, unknown>

export type Checked = { verdict: Verdict; course: string; simVersion: number } | { status: number; error: string }

export async function verifyRound(body: RoundBody | null): Promise<Checked> {
  if (!body || typeof body !== "object" || !body.trace || typeof body.trace !== "object") {
    return { status: 400, error: "Send JSON: { trace, claimed, fingerprint }." }
  }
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
    if (e instanceof SimError || e instanceof SyntaxError) return { status: 400, error: `That isn’t a round the sim can read: ${e.message}` }
    throw e
  }
  const t = body.trace as { course?: unknown; sim_version?: unknown }
  return { verdict, course: String(t.course ?? ""), simVersion: Number(t.sim_version ?? 0) }
}

/** When a week's board closes: the following Monday, 00:00 UTC. */
export function weekCloses(week: string): Date {
  const m = /^(\d{4})-W(\d{2})$/.exec(week)
  if (!m) throw new Error(`not an ISO week: ${week}`)
  const year = Number(m[1])
  const jan4 = Date.UTC(year, 0, 4)
  const dow = (new Date(jan4).getUTCDay() + 6) % 7
  const week1Monday = jan4 - dow * 86_400_000
  return new Date(week1Monday + Number(m[2]) * 7 * 86_400_000)
}

/**
 * Delete the swing traces whose keeping time has passed: a week after their board closed.
 * Runs before every post and once a day (/api/cron/purge), so the promise holds in a week
 * nobody posts. The clock is the app's, the same one that decides which week it is.
 */
export async function purgeTraces(now = new Date()): Promise<number> {
  const gone = await db()`delete from weekly_traces where expires_at < ${now}`
  return gone.count
}
