import { COURSES } from "@/lib/courses"
import { db, hasDatabase, noDatabase } from "@/lib/db"
import { playerFrom, readJson, unauthorized } from "@/lib/server/players"
import { serverSim, today } from "@/lib/sim/server"
import { MAX_ROUND_BYTES, purgeTraces, verifyRound, weekCloses, type RoundBody } from "@/lib/weekly/verify"

// The weekly board. Without a database both reading and posting refuse plainly: an empty
// board would read as "nobody played", which isn't true either.

const WEEK = /^\d{4}-W\d{2}$/
// Swings behind a posted card are kept until a week after the board closes, long enough to
// re-check a disputed score, then deleted. The score stays.
const TRACE_DAYS = 7

type Row = { id: string; name: string; total: number; to_par: number; scores: number[]; created_at: Date; player_id: string }

function ranked(rows: Row[], me: string | null) {
  let rank = 0
  return rows.map((r, i) => {
    if (i === 0 || r.total !== rows[i - 1].total) rank = i + 1
    const tied = rows.some((o, j) => j !== i && o.total === r.total)
    return { rank, tied, name: r.name, total: r.total, to_par: r.to_par, scores: r.scores, posted: r.created_at.toISOString(), you: r.player_id === me }
  })
}

export async function GET(req: Request) {
  if (!hasDatabase()) return noDatabase()
  const url = new URL(req.url)
  let week = url.searchParams.get("week")
  if (week && !WEEK.test(week)) return Response.json({ ok: false, error: "Ask for a week like 2026-W10." }, { status: 400 })
  week ??= (await serverSim()).call<{ week: string }>({ cmd: "weekly", courses: COURSES, days: today() }).week
  const me = await playerFrom(req)
  const sql = db()
  const rows = await sql<Row[]>`
    select e.id::text, p.name, e.total, e.to_par, e.scores, e.created_at, e.player_id::text
    from weekly_entries e join players p on p.id = e.player_id
    where e.week = ${week}
    order by e.total, e.created_at
    limit 500`
  return Response.json({ ok: true, week, closes: weekCloses(week).toISOString(), entries: ranked(rows, me?.id ?? null) })
}

/** Post this week's round: checked again from the swings, then kept as your one card. */
export async function POST(req: Request) {
  if (!hasDatabase()) return noDatabase("Your round can still be checked; it can't be posted.")
  const me = await playerFrom(req)
  if (!me) return unauthorized()
  const read = await readJson<RoundBody>(req, MAX_ROUND_BYTES)
  if ("error" in read) return Response.json({ ok: false, error: read.error }, { status: read.status })
  if (!Array.isArray(read.body?.claimed) || typeof read.body?.fingerprint !== "string") {
    return Response.json(
      { ok: false, error: "Send the card and fingerprint your browser worked out, so the server can show it got the same." },
      { status: 400 },
    )
  }
  await purgeTraces()
  const checked = await verifyRound(read.body)
  if ("error" in checked) return Response.json({ ok: false, error: checked.error }, { status: checked.status })
  const { verdict, course, simVersion } = checked
  if (!verdict.ok) return Response.json({ ...verdict, posted: false }, { status: 422 })

  const sql = db()
  const expires = new Date(weekCloses(verdict.week).getTime() + TRACE_DAYS * 86_400_000)
  const posted = await sql.begin(async (tx) => {
    const [entry] = await tx<{ id: string }[]>`
      insert into weekly_entries (player_id, week, course, total, to_par, scores, fingerprint, sim_version)
      values (${me.id}, ${verdict.week}, ${course}, ${verdict.total}, ${verdict.to_par}, ${verdict.card.scores}, ${verdict.fingerprint}, ${simVersion})
      on conflict do nothing
      returning id::text`
    if (!entry) return null
    await tx`insert into weekly_traces (entry_id, trace, expires_at) values (${entry.id}, ${tx.json(read.body.trace as never)}, ${expires})`
    return entry
  })
  if (!posted) {
    const [mine] = await sql`select 1 from weekly_entries where player_id = ${me.id} and week = ${verdict.week}`
    const error = mine
      ? `You've already posted a card for ${verdict.week}. The first one you post is the one that counts.`
      : "That exact round is already on the board under another name. Each round can be posted once."
    return Response.json({ ok: false, posted: false, week: verdict.week, error }, { status: 409 })
  }
  const [{ ahead }] = await sql<{ ahead: number }[]>`
    select count(*)::int as ahead from weekly_entries where week = ${verdict.week} and total < ${verdict.total}`
  return Response.json({ ...verdict, posted: true, rank: ahead + 1, traces_kept_until: expires.toISOString() }, { status: 201 })
}
